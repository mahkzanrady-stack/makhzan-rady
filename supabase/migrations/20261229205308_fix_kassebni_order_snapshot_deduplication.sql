CREATE OR REPLACE FUNCTION public.enqueue_kassebni_order_snapshot(
  p_order_id uuid,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_customer public.beneficiaries%ROWTYPE;
  v_zone public.delivery_zones%ROWTYPE;
  v_gov public.governorates%ROWTYPE;
  v_payload jsonb;
  v_installation record;
  v_effective_event text;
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
    'order_created_at', v_order.created_at,
    'order_reference', v_order.order_reference,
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
        'modrator_product_id', p.modrator_product_id,
        'product_name', p.name,
        'image_url', p.image_url,
        'variant_id', oi.variant_id,
        'variant_name', pv.name,
        'quantity', oi.quantity,
        'unit_price', oi.unit_price,
        'purchase_price', coalesce(nullif(oi.unit_cost, 0), nullif(pv.purchase_price, 0), p.purchase_price, 0)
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
      AND a.slug = 'kassebni'
      AND a.is_active
      AND i.status = 'active'
      AND i.scopes && array['orders:read', 'orders:write']::text[]
  LOOP
    v_effective_event := p_event_type;
    IF p_event_type = 'order.updated' AND EXISTS (
      SELECT 1
      FROM public.integration_outbox_events e
      WHERE e.installation_id = v_installation.installation_id
        AND e.aggregate_type = 'order'
        AND e.aggregate_id = v_order.id
        AND e.event_type = 'order.created'
        AND e.status = 'pending'
        AND e.idempotency_key = 'kassebni:order.created:' || v_installation.installation_id::text || ':' ||
          v_order.id::text || ':tx:' || txid_current()::text
    ) THEN
      v_effective_event := 'order.created';
    END IF;

    v_payload := jsonb_set(v_payload, '{event}', to_jsonb(v_effective_event), true);

    INSERT INTO public.integration_outbox_events(
      user_id, provider, app_slug, installation_id, environment, event_type,
      aggregate_type, aggregate_id, idempotency_key, payload
    ) VALUES (
      v_order.user_id, v_installation.slug, v_installation.slug,
      v_installation.installation_id, v_installation.environment, v_effective_event,
      'order', v_order.id,
      'kassebni:' || v_effective_event || ':' || v_installation.installation_id::text || ':' ||
        v_order.id::text || ':tx:' || txid_current()::text,
      v_payload
    )
    ON CONFLICT (idempotency_key) DO UPDATE SET
      payload = EXCLUDED.payload,
      updated_at = now()
    WHERE public.integration_outbox_events.status = 'pending';
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid, text) TO service_role;
