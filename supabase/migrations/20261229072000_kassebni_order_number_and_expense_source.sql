-- Keep Dafter's local order number visible across Dafter, Modrator and Kassebni.
CREATE OR REPLACE FUNCTION public.enqueue_kassebni_order_snapshot(
  p_order_id uuid,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_customer public.beneficiaries%ROWTYPE;
  v_zone public.delivery_zones%ROWTYPE;
  v_gov public.governorates%ROWTYPE;
  v_payload jsonb;
  v_installation record;
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN
    RETURN;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_customer FROM public.beneficiaries WHERE id = v_order.beneficiary_id;
  SELECT * INTO v_zone FROM public.delivery_zones WHERE id = v_order.zone_id;
  SELECT * INTO v_gov FROM public.governorates WHERE id = v_zone.governorate_id;

  v_payload := jsonb_build_object(
    'event', p_event_type,
    'dafter_order_id', v_order.id,
    'dafter_order_no', v_order.order_no,
    'order_no', v_order.order_no,
    'modrator_order_id', v_order.modrator_order_id,
    'customer_id', v_order.beneficiary_id,
    'dafter_customer_id', v_order.beneficiary_id,
    'customer_name', v_customer.name,
    'customer_phone', v_customer.phone,
    'customer_alternate_phone', v_customer.alternate_phone,
    'governorate_id', v_zone.governorate_id,
    'governorate_name', coalesce(v_gov.name, nullif(btrim(v_order.customer_governorate), ''), v_customer.governorate),
    'zone_id', v_order.zone_id,
    'zone_name', v_zone.name,
    'customer_address', v_order.address,
    'shipping_price', coalesce(v_order.shipping_cost, 0),
    'pickup_price', coalesce(v_order.total_amount, 0),
    'pieces_count', coalesce((select sum(oi.quantity) from public.order_items oi where oi.order_id = v_order.id), 0),
    'occurred_at', statement_timestamp(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'order_item_id', oi.id,
        'product_id', oi.product_id,
        'product_name', p.name,
        'variant_id', oi.variant_id,
        'variant_name', pv.name,
        'quantity', oi.quantity,
        'unit_price', oi.unit_price
      ) order by oi.created_at, oi.id)
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      left join public.product_variants pv on pv.id = oi.variant_id
      where oi.order_id = v_order.id
    ), '[]'::jsonb)
  );

  FOR v_installation IN
    SELECT i.installation_id, i.environment, i.user_id, a.slug
    FROM public.integration_installations i
    JOIN public.integration_apps a ON a.id = i.app_id
    WHERE i.user_id = v_order.user_id
      AND a.slug = 'kassebni' AND a.is_active AND i.status = 'active'
      AND i.scopes && array['orders:read','orders:write']::text[]
  LOOP
    INSERT INTO public.integration_outbox_events(
      user_id, provider, app_slug, installation_id, environment, event_type,
      aggregate_type, aggregate_id, idempotency_key, payload
    ) VALUES (
      v_order.user_id, v_installation.slug, v_installation.slug, v_installation.installation_id,
      v_installation.environment, p_event_type, 'order', v_order.id,
      'kassebni:' || p_event_type || ':' || v_installation.installation_id::text || ':' ||
      v_order.id::text || ':' || clock_timestamp()::text || ':' || md5(v_payload::text), v_payload
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END LOOP;
END;
$$;

-- Existing operations are the canonical expense entry point in Dafter.
CREATE OR REPLACE FUNCTION public.recalculate_user_operating_costs(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_total numeric := 0; v_eligible integer := 0; v_per_order numeric := 0;
  v_ads numeric := 0; v_packaging numeric := 0; v_salaries numeric := 0;
  v_rent numeric := 0; v_transport numeric := 0; v_bonuses numeric := 0;
  v_breakdown jsonb; v_order record; v_existing_version integer;
  v_existing_actual numeric; v_order_breakdown jsonb;
  v_local timestamp; v_start_local timestamp;
  v_period_start timestamptz; v_period_end timestamptz;
  v_expense_source record;
BEGIN
  v_local := statement_timestamp() AT TIME ZONE 'Africa/Cairo';
  v_start_local := (v_local::date - (((extract(dow from v_local)::integer - 6 + 7) % 7)::integer))::timestamp + time '10:00';
  IF v_local < v_start_local THEN v_start_local := v_start_local - interval '7 days'; END IF;
  v_period_start := v_start_local AT TIME ZONE 'Africa/Cairo';
  v_period_end := v_period_start + interval '7 days';

  -- Read both supported ledgers. The current UI records expenses as operations/cash_effects;
  -- money_transactions remains supported for legacy/manual entries.
  FOR v_expense_source IN
    SELECT category, amount FROM (
      SELECT lower(coalesce(mt.notes, '') || ' ' || coalesce(t.name, '')) AS category,
             mt.amount::numeric AS amount
      FROM public.money_transactions mt
      LEFT JOIN public.movement_types t ON t.id = mt.type_id
      WHERE mt.user_id = p_user_id AND mt.direction = 'out' AND mt.deleted_at IS NULL
        AND mt.occurred_at >= v_period_start AND mt.occurred_at < v_period_end
        AND lower(coalesce(mt.notes, '') || ' ' || coalesce(t.name, '')) NOT LIKE '%kassebni%'
        AND lower(coalesce(mt.notes, '') || ' ' || coalesce(t.name, '')) NOT LIKE '%كسبني%'
      UNION ALL
      SELECT lower(coalesce(o.reference, '') || ' ' || coalesce(o.notes, '')) AS category,
             abs(ce.amount_delta)::numeric AS amount
      FROM public.operations o
      JOIN public.cash_effects ce ON ce.operation_id = o.id AND ce.user_id = o.user_id
      WHERE o.user_id = p_user_id AND o.type = 'expense' AND o.status = 'active'
        AND ce.amount_delta < 0 AND ce.occurred_at >= v_period_start AND ce.occurred_at < v_period_end
        AND lower(coalesce(o.reference, '') || ' ' || coalesce(o.notes, '')) NOT LIKE '%kassebni%'
        AND lower(coalesce(o.reference, '') || ' ' || coalesce(o.notes, '')) NOT LIKE '%كسبني%'
    ) sources
  LOOP
    IF v_expense_source.category LIKE '%اعلان%' OR v_expense_source.category LIKE '%إعلان%' OR v_expense_source.category LIKE '%ads%' OR v_expense_source.category LIKE '%تسويق%' THEN
      v_ads := v_ads + v_expense_source.amount;
    ELSIF v_expense_source.category LIKE '%تغليف%' OR v_expense_source.category LIKE '%packaging%' THEN
      v_packaging := v_packaging + v_expense_source.amount;
    ELSIF v_expense_source.category LIKE '%مرتب%' OR v_expense_source.category LIKE '%راتب%' OR v_expense_source.category LIKE '%رواتب%' OR v_expense_source.category LIKE '%salar%' THEN
      v_salaries := v_salaries + v_expense_source.amount;
    ELSIF v_expense_source.category LIKE '%ايجار%' OR v_expense_source.category LIKE '%إيجار%' OR v_expense_source.category LIKE '%rent%' THEN
      v_rent := v_rent + v_expense_source.amount;
    ELSIF v_expense_source.category LIKE '%مواصلات%' OR v_expense_source.category LIKE '%نقل%' OR v_expense_source.category LIKE '%transport%' THEN
      v_transport := v_transport + v_expense_source.amount;
    ELSIF v_expense_source.category LIKE '%حافز%' OR v_expense_source.category LIKE '%حوافز%' OR v_expense_source.category LIKE '%مكاف%' OR v_expense_source.category LIKE '%bonus%' THEN
      v_bonuses := v_bonuses + v_expense_source.amount;
    END IF;
  END LOOP;

  v_breakdown := jsonb_build_object('ads', v_ads, 'packaging', v_packaging, 'salaries', v_salaries, 'rent', v_rent, 'transport', v_transport, 'bonuses', v_bonuses);
  v_total := coalesce((SELECT sum(value::text::numeric) FROM jsonb_each(v_breakdown)), 0);
  SELECT count(*)::integer INTO v_eligible FROM public.orders o
   WHERE o.user_id = p_user_id AND NOT EXISTS (SELECT 1 FROM public.order_merchant_assignments oma WHERE oma.order_id = o.id);
  v_per_order := CASE WHEN v_eligible > 0 THEN round(v_total / v_eligible, 2) ELSE 0 END;

  INSERT INTO public.operating_cost_pool(user_id,total_pool_amount,breakdown,eligible_orders_count,per_order_cost,period_start,period_end,updated_at)
  VALUES(p_user_id,v_total,v_breakdown,v_eligible,v_per_order,v_period_start,v_period_end,now())
  ON CONFLICT(user_id) DO UPDATE SET total_pool_amount=excluded.total_pool_amount,breakdown=excluded.breakdown,eligible_orders_count=excluded.eligible_orders_count,per_order_cost=excluded.per_order_cost,period_start=excluded.period_start,period_end=excluded.period_end,updated_at=excluded.updated_at;

  FOR v_order IN SELECT o.id FROM public.orders o WHERE o.user_id = p_user_id AND NOT EXISTS(SELECT 1 FROM public.order_merchant_assignments oma WHERE oma.order_id=o.id) LOOP
    SELECT version,actual_total INTO v_existing_version,v_existing_actual FROM public.order_operating_costs WHERE order_id=v_order.id;
    IF v_existing_version IS NULL OR v_existing_actual IS DISTINCT FROM v_per_order THEN
      v_order_breakdown:=jsonb_build_object('ads',round((v_breakdown->>'ads')::numeric/nullif(v_eligible,0),2),'salaries',round((v_breakdown->>'salaries')::numeric/nullif(v_eligible,0),2),'rent',round((v_breakdown->>'rent')::numeric/nullif(v_eligible,0),2),'transport',round((v_breakdown->>'transport')::numeric/nullif(v_eligible,0),2),'bonuses',round((v_breakdown->>'bonuses')::numeric/nullif(v_eligible,0),2),'packaging',round((v_breakdown->>'packaging')::numeric/nullif(v_eligible,0),2));
      PERFORM public.upsert_order_operating_cost(p_user_id,v_order.id,v_per_order,v_per_order,false,coalesce(v_order_breakdown,'{}'::jsonb),coalesce(v_existing_version,0)+1,'dafter');
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.recalculate_operating_costs_on_operation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.recalculate_user_operating_costs(coalesce(NEW.user_id, OLD.user_id));
  RETURN coalesce(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS operations_operating_cost_recalculate ON public.operations;
CREATE TRIGGER operations_operating_cost_recalculate
AFTER INSERT OR UPDATE OR DELETE ON public.operations
FOR EACH ROW EXECUTE FUNCTION public.recalculate_operating_costs_on_operation();

ALTER TABLE public.operating_cost_pool ADD COLUMN IF NOT EXISTS period_start timestamptz;
ALTER TABLE public.operating_cost_pool ADD COLUMN IF NOT EXISTS period_end timestamptz;

ALTER TABLE public.operating_cost_pool ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON FUNCTION public.recalculate_user_operating_costs(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_user_operating_costs(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid,text) TO service_role;

DO $$ DECLARE u record; BEGIN
  FOR u IN SELECT DISTINCT user_id FROM public.orders
           UNION SELECT DISTINCT i.user_id FROM public.integration_installations i JOIN public.integration_apps a ON a.id=i.app_id WHERE a.slug='kassebni' AND i.status='active'
  LOOP PERFORM public.recalculate_user_operating_costs(u.user_id); END LOOP;
END $$;
