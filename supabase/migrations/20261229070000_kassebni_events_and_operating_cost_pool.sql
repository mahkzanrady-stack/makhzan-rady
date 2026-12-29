-- Kassebni order/product snapshots, echo guards, and live operating-cost pool.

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
    select i.installation_id, i.environment, i.user_id, a.slug
    from public.integration_installations i
    join public.integration_apps a on a.id = i.app_id
    where i.user_id = v_order.user_id
      and a.slug = 'kassebni'
      and a.is_active
      and i.status = 'active'
      and i.scopes && array['orders:read', 'orders:write']::text[]
  LOOP
    insert into public.integration_outbox_events
      (user_id, provider, app_slug, installation_id, environment, event_type,
       aggregate_type, aggregate_id, idempotency_key, payload)
    values
      (v_order.user_id, v_installation.slug, v_installation.slug,
       v_installation.installation_id, v_installation.environment, p_event_type,
       'order', v_order.id,
       'kassebni:' || p_event_type || ':' || v_installation.installation_id::text || ':' ||
       v_order.id::text || ':' || clock_timestamp()::text || ':' || md5(v_payload::text),
       v_payload)
    on conflict (idempotency_key) do nothing;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_kassebni_order_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.beneficiary_id IS NOT DISTINCT FROM NEW.beneficiary_id
     AND OLD.shipping_cost IS NOT DISTINCT FROM NEW.shipping_cost
     AND OLD.total_amount IS NOT DISTINCT FROM NEW.total_amount
     AND OLD.address IS NOT DISTINCT FROM NEW.address
     AND OLD.zone_id IS NOT DISTINCT FROM NEW.zone_id
     AND OLD.customer_governorate IS NOT DISTINCT FROM NEW.customer_governorate
     AND OLD.modrator_order_id IS NOT DISTINCT FROM NEW.modrator_order_id
     AND OLD.notes IS NOT DISTINCT FROM NEW.notes THEN
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_kassebni_order_snapshot(NEW.id,
    case when TG_OP = 'INSERT' then 'order.created' else 'order.updated' end);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_kassebni_order_item_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_order_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN OLD; END IF;
    v_order_id := OLD.order_id;
  ELSE
    IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN NEW; END IF;
    v_order_id := NEW.order_id;
  END IF;
  IF EXISTS (select 1 from public.orders where id = v_order_id and created_at >= transaction_timestamp()) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_kassebni_order_snapshot(v_order_id, 'order.updated');
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_kassebni_beneficiary_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_order_id uuid;
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN NEW; END IF;
  FOR v_order_id IN select id from public.orders where beneficiary_id = NEW.id LOOP
    PERFORM public.enqueue_kassebni_order_snapshot(v_order_id, 'order.updated');
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS beneficiaries_kassebni_order_update_outbox ON public.beneficiaries;
CREATE TRIGGER beneficiaries_kassebni_order_update_outbox
AFTER UPDATE OF name, phone, alternate_phone, governorate, city, region, landmark ON public.beneficiaries
FOR EACH ROW EXECUTE FUNCTION public.enqueue_kassebni_beneficiary_write();

CREATE OR REPLACE FUNCTION public.enqueue_kassebni_product_snapshot(
  p_product_id uuid,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_payload jsonb;
  v_installation record;
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN; END IF;
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RETURN; END IF;
  v_payload := jsonb_build_object(
    'event', p_event_type,
    'product_id', v_product.id,
    'modrator_product_id', v_product.modrator_product_id,
    'name', v_product.name,
    'image_url', v_product.image_url,
    'occurred_at', statement_timestamp(),
    'variants', coalesce((select jsonb_agg(jsonb_build_object(
      'variant_id', pv.id,
      'modrator_variant_id', pv.modrator_variant_id,
      'name', pv.name,
      'is_active', pv.is_active
    ) order by pv.created_at, pv.id) from public.product_variants pv where pv.product_id = v_product.id), '[]'::jsonb)
  );
  FOR v_installation IN
    select i.installation_id, i.environment, i.user_id, a.slug
    from public.integration_installations i
    join public.integration_apps a on a.id = i.app_id
    where i.user_id = v_product.user_id
      and a.slug = 'kassebni'
      and a.is_active
      and i.status = 'active'
      and i.scopes && array['inventory:write', 'inventory:read']::text[]
  LOOP
    insert into public.integration_outbox_events
      (user_id, provider, app_slug, installation_id, environment, event_type,
       aggregate_type, aggregate_id, product_id, idempotency_key, payload)
    values
      (v_product.user_id, v_installation.slug, v_installation.slug,
       v_installation.installation_id, v_installation.environment, p_event_type,
       'product', v_product.id, v_product.id,
       'kassebni:' || p_event_type || ':' || v_installation.installation_id::text || ':' ||
       v_product.id::text || ':' || clock_timestamp()::text || ':' || md5(v_payload::text),
       v_payload)
    on conflict (idempotency_key) do nothing;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_kassebni_product_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.name IS NOT DISTINCT FROM NEW.name
     AND OLD.modrator_product_id IS NOT DISTINCT FROM NEW.modrator_product_id
     AND OLD.image_url IS NOT DISTINCT FROM NEW.image_url
     AND OLD.is_active IS NOT DISTINCT FROM NEW.is_active THEN RETURN NEW; END IF;
  PERFORM public.enqueue_kassebni_product_snapshot(NEW.id,
    case when TG_OP = 'INSERT' then 'product.created' else 'product.updated' end);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_kassebni_product_variant_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_product_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN OLD; END IF;
    v_product_id := OLD.product_id;
  ELSE
    IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN RETURN NEW; END IF;
    v_product_id := NEW.product_id;
  END IF;
  IF EXISTS (select 1 from public.products where id = v_product_id and created_at >= transaction_timestamp()) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_kassebni_product_snapshot(v_product_id, 'product.updated');
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_order_operating_cost(
  p_user_id uuid, p_order_id uuid, p_expected_total numeric, p_actual_total numeric,
  p_is_confirmed boolean, p_breakdown jsonb, p_version integer, p_source text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_current_version integer;
  v_modrator_order_id text;
  v_payload jsonb;
  v_now timestamptz := now();
BEGIN
  IF p_expected_total IS NULL OR p_expected_total < 0 OR p_actual_total IS NULL OR p_actual_total < 0 THEN
    RAISE EXCEPTION 'operating_cost_negative_total';
  END IF;
  IF p_breakdown IS NOT NULL AND jsonb_typeof(p_breakdown) <> 'object' THEN
    RAISE EXCEPTION 'operating_cost_invalid_breakdown';
  END IF;
  IF EXISTS (select 1 from jsonb_object_keys(coalesce(p_breakdown, '{}'::jsonb)) k(key)
             where k.key not in ('shipping','return_shipping','packaging','courier_fee','other','ads','salaries','rent','transport','bonuses')) THEN
    RAISE EXCEPTION 'operating_cost_invalid_breakdown_key';
  END IF;
  IF EXISTS (select 1 from jsonb_each(coalesce(p_breakdown, '{}'::jsonb)) e(key,value)
             where jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}')::numeric < 0) THEN
    RAISE EXCEPTION 'operating_cost_negative_breakdown_value';
  END IF;
  select version into v_current_version from public.order_operating_costs where order_id = p_order_id and user_id = p_user_id;
  IF FOUND AND p_version <= v_current_version THEN RETURN jsonb_build_object('updated', false, 'reason', 'stale_version'); END IF;
  insert into public.order_operating_costs
    (order_id,user_id,expected_total,actual_total,is_confirmed,currency,breakdown,version,source,updated_at)
  values (p_order_id,p_user_id,p_expected_total,p_actual_total,coalesce(p_is_confirmed,false),'EGP',coalesce(p_breakdown,'{}'::jsonb),p_version,coalesce(p_source,'dafter'),v_now)
  on conflict (order_id) do update set expected_total=excluded.expected_total, actual_total=excluded.actual_total,
    is_confirmed=excluded.is_confirmed, breakdown=excluded.breakdown, version=excluded.version,
    source=excluded.source, updated_at=excluded.updated_at
  where order_operating_costs.user_id=excluded.user_id and excluded.version>order_operating_costs.version;
  IF NOT FOUND THEN RETURN jsonb_build_object('updated', false, 'reason', 'stale_version'); END IF;
  select modrator_order_id into v_modrator_order_id from public.orders where id=p_order_id and user_id=p_user_id;
  v_payload := jsonb_build_object('event','order.operating_cost_updated','dafter_order_id',p_order_id,
    'modrator_order_id',v_modrator_order_id,'expected_total',p_expected_total,'actual_total',p_actual_total,
    'total_operating_cost',p_actual_total,'is_confirmed',coalesce(p_is_confirmed,false),'currency','EGP',
    'version',p_version,'breakdown',coalesce(p_breakdown,'{}'::jsonb),'occurred_at',v_now::text);
  insert into public.integration_outbox_events
    (user_id,provider,app_slug,installation_id,environment,event_type,aggregate_type,aggregate_id,idempotency_key,payload)
  select i.user_id,a.slug,a.slug,i.installation_id,i.environment,'order.operating_cost_updated','order',p_order_id,
    'order.operating_cost_updated:'||i.installation_id::text||':'||p_order_id::text||':'||p_version::text,v_payload
  from public.integration_installations i join public.integration_apps a on a.id=i.app_id
  where i.user_id=p_user_id and a.slug='kassebni' and a.is_active and i.status='active'
    and i.scopes && array['orders:read','orders:write']::text[]
  on conflict (idempotency_key) do nothing;
  return jsonb_build_object('updated',true);
END;
$$;

CREATE TABLE IF NOT EXISTS public.operating_cost_pool (
  user_id uuid PRIMARY KEY,
  total_pool_amount numeric NOT NULL DEFAULT 0 CHECK (total_pool_amount >= 0),
  breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  eligible_orders_count integer NOT NULL DEFAULT 0 CHECK (eligible_orders_count >= 0),
  per_order_cost numeric NOT NULL DEFAULT 0 CHECK (per_order_cost >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.operating_cost_pool ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS operating_cost_pool_authenticated_read ON public.operating_cost_pool;
CREATE POLICY operating_cost_pool_authenticated_read ON public.operating_cost_pool FOR SELECT TO authenticated USING (user_id=auth.uid());
GRANT SELECT ON public.operating_cost_pool TO authenticated;
GRANT ALL ON public.operating_cost_pool TO service_role;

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
  v_breakdown jsonb; v_order record; v_existing_version integer; v_existing_actual numeric; v_order_breakdown jsonb;
BEGIN
  select coalesce(sum(case when lower(coalesce(t.name,'')) like '%اعلان%' or lower(coalesce(t.name,'')) like '%إعلان%' or lower(coalesce(t.name,'')) like '%ads%' or lower(coalesce(t.name,'')) like '%تسويق%' then mt.amount else 0 end),0),
         coalesce(sum(case when lower(coalesce(t.name,'')) like '%تغليف%' or lower(coalesce(t.name,'')) like '%packaging%' then mt.amount else 0 end),0),
         coalesce(sum(case when lower(coalesce(t.name,'')) like '%مرتب%' or lower(coalesce(t.name,'')) like '%راتب%' or lower(coalesce(t.name,'')) like '%رواتب%' or lower(coalesce(t.name,'')) like '%salar%' then mt.amount else 0 end),0),
         coalesce(sum(case when lower(coalesce(t.name,'')) like '%ايجار%' or lower(coalesce(t.name,'')) like '%إيجار%' or lower(coalesce(t.name,'')) like '%rent%' then mt.amount else 0 end),0),
         coalesce(sum(case when lower(coalesce(t.name,'')) like '%مواصلات%' or lower(coalesce(t.name,'')) like '%نقل%' or lower(coalesce(t.name,'')) like '%transport%' then mt.amount else 0 end),0),
         coalesce(sum(case when lower(coalesce(t.name,'')) like '%حافز%' or lower(coalesce(t.name,'')) like '%حوافز%' or lower(coalesce(t.name,'')) like '%مكاف%' or lower(coalesce(t.name,'')) like '%bonus%' then mt.amount else 0 end),0)
    into v_ads, v_packaging, v_salaries, v_rent, v_transport, v_bonuses
    from public.money_transactions mt left join public.movement_types t on t.id=mt.type_id
   where mt.user_id=p_user_id and mt.direction='out' and mt.deleted_at is null
     and lower(coalesce(mt.notes,'')||' '||coalesce(t.name,'')) not like '%kassebni%'
     and lower(coalesce(mt.notes,'')||' '||coalesce(t.name,'')) not like '%كسبني%';
  v_breakdown := jsonb_build_object('ads',v_ads,'packaging',v_packaging,'salaries',v_salaries,'rent',v_rent,'transport',v_transport,'bonuses',v_bonuses);
  v_total := coalesce((select sum(value::text::numeric) from jsonb_each(v_breakdown)),0);
  select count(*)::integer into v_eligible from public.orders o where o.user_id=p_user_id and not exists (select 1 from public.order_merchant_assignments oma where oma.order_id=o.id);
  v_per_order := case when v_eligible > 0 then round(v_total/v_eligible,2) else 0 end;
  insert into public.operating_cost_pool(user_id,total_pool_amount,breakdown,eligible_orders_count,per_order_cost,updated_at)
  values(p_user_id,v_total,v_breakdown,v_eligible,v_per_order,now())
  on conflict(user_id) do update set total_pool_amount=excluded.total_pool_amount,breakdown=excluded.breakdown,eligible_orders_count=excluded.eligible_orders_count,per_order_cost=excluded.per_order_cost,updated_at=excluded.updated_at;
  for v_order in select o.id from public.orders o where o.user_id=p_user_id and not exists(select 1 from public.order_merchant_assignments oma where oma.order_id=o.id) loop
    select version, actual_total into v_existing_version, v_existing_actual from public.order_operating_costs where order_id=v_order.id;
    if v_existing_version is null or v_existing_actual is distinct from v_per_order then
      v_order_breakdown := jsonb_build_object('ads',round((v_breakdown->>'ads')::numeric/nullif(v_eligible,0),2),'salaries',round((v_breakdown->>'salaries')::numeric/nullif(v_eligible,0),2),'rent',round((v_breakdown->>'rent')::numeric/nullif(v_eligible,0),2),'transport',round((v_breakdown->>'transport')::numeric/nullif(v_eligible,0),2),'bonuses',round((v_breakdown->>'bonuses')::numeric/nullif(v_eligible,0),2),'packaging',round((v_breakdown->>'packaging')::numeric/nullif(v_eligible,0),2));
      perform public.upsert_order_operating_cost(p_user_id,v_order.id,v_per_order,v_per_order,false,coalesce(v_order_breakdown,'{}'::jsonb),coalesce(v_existing_version,0)+1,'dafter');
    end if;
  end loop;
END;
$$;

CREATE OR REPLACE FUNCTION public.recalculate_user_operating_costs_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN PERFORM public.recalculate_user_operating_costs(NEW.user_id); END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP='DELETE' OR OLD.user_id IS DISTINCT FROM NEW.user_id) THEN PERFORM public.recalculate_user_operating_costs(OLD.user_id); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS money_transactions_operating_cost_recalculate ON public.money_transactions;
CREATE TRIGGER money_transactions_operating_cost_recalculate AFTER INSERT OR UPDATE OR DELETE ON public.money_transactions FOR EACH ROW EXECUTE FUNCTION public.recalculate_user_operating_costs_trigger();
DROP TRIGGER IF EXISTS order_merchant_assignments_operating_cost_recalculate ON public.order_merchant_assignments;
CREATE TRIGGER order_merchant_assignments_operating_cost_recalculate AFTER INSERT OR UPDATE OR DELETE ON public.order_merchant_assignments FOR EACH ROW EXECUTE FUNCTION public.recalculate_user_operating_costs_trigger();
DROP TRIGGER IF EXISTS orders_operating_cost_recalculate ON public.orders;
CREATE TRIGGER orders_operating_cost_recalculate AFTER INSERT OR DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.recalculate_user_operating_costs_trigger();

INSERT INTO public.movement_types(user_id,domain,name,is_active)
SELECT p.id,'money',x.name,true FROM public.profiles p CROSS JOIN (values ('مواد تغليف'),('مرتبات'),('ايجارات'),('مواصلات'),('حوافز ومكافآت')) x(name)
WHERE NOT EXISTS (select 1 from public.movement_types mt where mt.user_id=p.id and mt.domain='money' and mt.name=x.name and mt.is_active);

DO $$ DECLARE u record; BEGIN
  FOR u IN select distinct user_id from public.orders union select distinct i.user_id from public.integration_installations i join public.integration_apps a on a.id=i.app_id where a.slug='kassebni' and i.status='active' LOOP
    PERFORM public.recalculate_user_operating_costs(u.user_id);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_kassebni_product_snapshot(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_product_snapshot(uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.recalculate_user_operating_costs(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_user_operating_costs(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.upsert_order_operating_cost(uuid,uuid,numeric,numeric,boolean,jsonb,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_order_operating_cost(uuid,uuid,numeric,numeric,boolean,jsonb,integer,text) TO service_role;
