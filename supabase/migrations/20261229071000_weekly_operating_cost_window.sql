ALTER TABLE public.operating_cost_pool ADD COLUMN IF NOT EXISTS period_start timestamptz;
ALTER TABLE public.operating_cost_pool ADD COLUMN IF NOT EXISTS period_end timestamptz;

-- Replaces recalculate_user_operating_costs: expenses are limited to the
-- current Saturday 10:00–Saturday 10:00 window in Africa/Cairo.
CREATE OR REPLACE FUNCTION public.recalculate_user_operating_costs(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, public AS $$
DECLARE
  v_total numeric := 0; v_eligible integer := 0; v_per_order numeric := 0;
  v_ads numeric := 0; v_packaging numeric := 0; v_salaries numeric := 0;
  v_rent numeric := 0; v_transport numeric := 0; v_bonuses numeric := 0;
  v_breakdown jsonb; v_order record; v_existing_version integer;
  v_existing_actual numeric; v_order_breakdown jsonb;
  v_local timestamp; v_start_local timestamp;
  v_period_start timestamptz; v_period_end timestamptz;
BEGIN
  v_local := statement_timestamp() AT TIME ZONE 'Africa/Cairo';
  v_start_local := (v_local::date - (((extract(dow from v_local)::integer - 6 + 7) % 7)::integer))::timestamp + time '10:00';
  IF v_local < v_start_local THEN v_start_local := v_start_local - interval '7 days'; END IF;
  v_period_start := v_start_local AT TIME ZONE 'Africa/Cairo';
  v_period_end := v_period_start + interval '7 days';

  SELECT coalesce(sum(CASE WHEN lower(coalesce(t.name,'')) LIKE '%اعلان%' OR lower(coalesce(t.name,'')) LIKE '%إعلان%' OR lower(coalesce(t.name,'')) LIKE '%ads%' OR lower(coalesce(t.name,'')) LIKE '%تسويق%' THEN mt.amount ELSE 0 END),0),
         coalesce(sum(CASE WHEN lower(coalesce(t.name,'')) LIKE '%تغليف%' OR lower(coalesce(t.name,'')) LIKE '%packaging%' THEN mt.amount ELSE 0 END),0),
         coalesce(sum(CASE WHEN lower(coalesce(t.name,'')) LIKE '%مرتب%' OR lower(coalesce(t.name,'')) LIKE '%راتب%' OR lower(coalesce(t.name,'')) LIKE '%رواتب%' OR lower(coalesce(t.name,'')) LIKE '%salar%' THEN mt.amount ELSE 0 END),0),
         coalesce(sum(CASE WHEN lower(coalesce(t.name,'')) LIKE '%ايجار%' OR lower(coalesce(t.name,'')) LIKE '%إيجار%' OR lower(coalesce(t.name,'')) LIKE '%rent%' THEN mt.amount ELSE 0 END),0),
         coalesce(sum(CASE WHEN lower(coalesce(t.name,'')) LIKE '%مواصلات%' OR lower(coalesce(t.name,'')) LIKE '%نقل%' OR lower(coalesce(t.name,'')) LIKE '%transport%' THEN mt.amount ELSE 0 END),0),
         coalesce(sum(CASE WHEN lower(coalesce(t.name,'')) LIKE '%حافز%' OR lower(coalesce(t.name,'')) LIKE '%حوافز%' OR lower(coalesce(t.name,'')) LIKE '%مكاف%' OR lower(coalesce(t.name,'')) LIKE '%bonus%' THEN mt.amount ELSE 0 END),0)
    INTO v_ads,v_packaging,v_salaries,v_rent,v_transport,v_bonuses
    FROM public.money_transactions mt LEFT JOIN public.movement_types t ON t.id=mt.type_id
   WHERE mt.user_id=p_user_id AND mt.direction='out' AND mt.deleted_at IS NULL
     AND mt.occurred_at>=v_period_start AND mt.occurred_at<v_period_end
     AND lower(coalesce(mt.notes,'')||' '||coalesce(t.name,'')) NOT LIKE '%kassebni%'
     AND lower(coalesce(mt.notes,'')||' '||coalesce(t.name,'')) NOT LIKE '%كسبني%';

  v_breakdown := jsonb_build_object('ads',v_ads,'packaging',v_packaging,'salaries',v_salaries,'rent',v_rent,'transport',v_transport,'bonuses',v_bonuses);
  v_total := coalesce((SELECT sum(value::text::numeric) FROM jsonb_each(v_breakdown)),0);
  SELECT count(*)::integer INTO v_eligible FROM public.orders o WHERE o.user_id=p_user_id AND NOT EXISTS (SELECT 1 FROM public.order_merchant_assignments oma WHERE oma.order_id=o.id);
  v_per_order := CASE WHEN v_eligible>0 THEN round(v_total/v_eligible,2) ELSE 0 END;

  INSERT INTO public.operating_cost_pool(user_id,total_pool_amount,breakdown,eligible_orders_count,per_order_cost,period_start,period_end,updated_at)
  VALUES(p_user_id,v_total,v_breakdown,v_eligible,v_per_order,v_period_start,v_period_end,now())
  ON CONFLICT(user_id) DO UPDATE SET total_pool_amount=excluded.total_pool_amount,breakdown=excluded.breakdown,eligible_orders_count=excluded.eligible_orders_count,per_order_cost=excluded.per_order_cost,period_start=excluded.period_start,period_end=excluded.period_end,updated_at=excluded.updated_at;

  FOR v_order IN SELECT o.id FROM public.orders o WHERE o.user_id=p_user_id AND NOT EXISTS(SELECT 1 FROM public.order_merchant_assignments oma WHERE oma.order_id=o.id) LOOP
    SELECT version,actual_total INTO v_existing_version,v_existing_actual FROM public.order_operating_costs WHERE order_id=v_order.id;
    IF v_existing_version IS NULL OR v_existing_actual IS DISTINCT FROM v_per_order THEN
      v_order_breakdown:=jsonb_build_object('ads',round((v_breakdown->>'ads')::numeric/nullif(v_eligible,0),2),'salaries',round((v_breakdown->>'salaries')::numeric/nullif(v_eligible,0),2),'rent',round((v_breakdown->>'rent')::numeric/nullif(v_eligible,0),2),'transport',round((v_breakdown->>'transport')::numeric/nullif(v_eligible,0),2),'bonuses',round((v_breakdown->>'bonuses')::numeric/nullif(v_eligible,0),2),'packaging',round((v_breakdown->>'packaging')::numeric/nullif(v_eligible,0),2));
      PERFORM public.upsert_order_operating_cost(p_user_id,v_order.id,v_per_order,v_per_order,false,coalesce(v_order_breakdown,'{}'::jsonb),coalesce(v_existing_version,0)+1,'dafter');
    END IF;
  END LOOP;
END;
$$;

DO $$ DECLARE u record; BEGIN
  FOR u IN SELECT DISTINCT user_id FROM public.orders
           UNION SELECT DISTINCT i.user_id FROM public.integration_installations i JOIN public.integration_apps a ON a.id=i.app_id WHERE a.slug='kassebni' AND i.status='active'
  LOOP PERFORM public.recalculate_user_operating_costs(u.user_id); END LOOP;
END $$;
