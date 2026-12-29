-- Dedicated Modrator product receiver and optional short order reference.
-- The existing stable modrator_order_id remains the order-matching key.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_reference text;

COMMENT ON COLUMN public.orders.order_reference IS
  'Optional short display reference supplied by Modrator; modrator_order_id remains the stable matching key.';

ALTER TABLE public.oauth_server_clients
  DROP CONSTRAINT IF EXISTS oauth_server_clients_scopes_supported;
ALTER TABLE public.oauth_server_clients
  ADD CONSTRAINT oauth_server_clients_scopes_supported
  CHECK (allowed_scopes <@ ARRAY[
    'user:profile'::text,
    'delivery_catalog:read'::text,
    'orders:read'::text,
    'orders:write'::text,
    'products:write'::text,
    'inventory:read'::text,
    'inventory:write'::text,
    'merchants:write'::text,
    'balances:write'::text,
    'commissions:write'::text
  ]);

ALTER TABLE public.oauth_authorization_codes
  DROP CONSTRAINT IF EXISTS oauth_authorization_codes_scopes_supported;
ALTER TABLE public.oauth_authorization_codes
  ADD CONSTRAINT oauth_authorization_codes_scopes_supported
  CHECK (scopes <@ ARRAY[
    'user:profile'::text,
    'delivery_catalog:read'::text,
    'orders:read'::text,
    'orders:write'::text,
    'products:write'::text,
    'inventory:read'::text,
    'inventory:write'::text,
    'merchants:write'::text,
    'balances:write'::text,
    'commissions:write'::text
  ]);

ALTER TABLE public.oauth_server_tokens
  DROP CONSTRAINT IF EXISTS oauth_server_tokens_scopes_supported;
ALTER TABLE public.oauth_server_tokens
  ADD CONSTRAINT oauth_server_tokens_scopes_supported
  CHECK (scopes <@ ARRAY[
    'user:profile'::text,
    'delivery_catalog:read'::text,
    'orders:read'::text,
    'orders:write'::text,
    'products:write'::text,
    'inventory:read'::text,
    'inventory:write'::text,
    'merchants:write'::text,
    'balances:write'::text,
    'commissions:write'::text
  ]);

UPDATE public.oauth_server_clients
SET allowed_scopes = array_append(allowed_scopes, 'products:write'),
    updated_at = now()
WHERE name = 'Modrator'
  AND NOT ('products:write' = ANY(allowed_scopes));

CREATE OR REPLACE FUNCTION public.apply_modrator_product_event(
  p_user_id uuid,
  p_installation_id uuid,
  p_token_hash text,
  p_payload_hash text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_receipt public.integration_inbox_events%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_event text := p_payload->>'event';
  v_key text := p_payload->>'idempotency_key';
  v_remote_id text := NULLIF(btrim(p_payload->>'modrator_product_id'), '');
  v_name text := NULLIF(btrim(p_payload->>'name'), '');
  v_created boolean;
  v_result jsonb;
  v_price numeric;
BEGIN
  IF v_event IS NULL OR v_event NOT IN ('product.created', 'product.updated')
     OR v_key IS NULL OR length(v_key) NOT BETWEEN 1 AND 200
     OR v_remote_id IS NULL OR length(v_remote_id) > 200
     OR v_name IS NULL OR length(v_name) > 300
     OR p_payload_hash IS NULL OR p_payload_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('error', 'validation_error', 'http_status', 422);
  END IF;
  IF (p_payload ? 'purchase_price')
     AND jsonb_typeof(p_payload->'purchase_price') NOT IN ('number', 'null') THEN
    RETURN jsonb_build_object('error', 'validation_error', 'http_status', 422);
  END IF;
  IF jsonb_typeof(p_payload->'purchase_price') = 'number' THEN
    v_price := (p_payload->>'purchase_price')::numeric;
    IF v_price < 0 OR v_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
      RETURN jsonb_build_object('error', 'validation_error', 'http_status', 422);
    END IF;
  END IF;
  IF (p_payload ? 'image_url')
     AND jsonb_typeof(p_payload->'image_url') NOT IN ('string', 'null') THEN
    RETURN jsonb_build_object('error', 'validation_error', 'http_status', 422);
  END IF;
  IF p_payload ? 'installation_id'
     AND p_payload->>'installation_id' IS DISTINCT FROM p_installation_id::text THEN
    RETURN jsonb_build_object('error', 'installation_mismatch', 'http_status', 403);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.oauth_server_tokens t
    JOIN public.oauth_server_clients c ON c.id = t.client_id
    JOIN public.integration_installations i
      ON i.client_id = t.client_id
     AND i.user_id = t.user_id
     AND i.installation_id = t.installation_id
    JOIN public.integration_apps a ON a.id = i.app_id
    WHERE t.access_token_hash = p_token_hash
      AND t.user_id = p_user_id
      AND t.installation_id = p_installation_id
      AND t.revoked_at IS NULL
      AND t.expires_at > now()
      AND 'products:write' = ANY(t.scopes)
      AND c.name = 'Modrator'
      AND c.is_active
      AND i.environment = 'live'
      AND i.status = 'active'
      AND a.slug = 'modrator'
      AND a.is_active
  ) THEN
    RAISE EXCEPTION 'invalid_installation_authorization' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':' || p_installation_id::text || ':product-event:' || v_key, 0)
  );
  SELECT * INTO v_receipt
  FROM public.integration_inbox_events
  WHERE user_id = p_user_id
    AND installation_id = p_installation_id
    AND event_key = v_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_receipt.payload_hash <> p_payload_hash THEN
      RETURN jsonb_build_object('error', 'idempotency_payload_conflict', 'http_status', 409);
    END IF;
    RETURN v_receipt.result || jsonb_build_object('duplicate', true);
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':modrator-product:' || v_remote_id, 0)
  );
  SELECT * INTO v_product
  FROM public.products
  WHERE user_id = p_user_id
    AND modrator_product_id = v_remote_id
  FOR UPDATE;
  v_created := NOT FOUND;

  BEGIN
    IF v_created THEN
      INSERT INTO public.products(user_id, name, modrator_product_id, image_url, purchase_price)
      VALUES (
        p_user_id,
        v_name,
        v_remote_id,
        CASE WHEN jsonb_typeof(p_payload->'image_url') = 'string'
          THEN NULLIF(btrim(p_payload->>'image_url'), '') ELSE NULL END,
        coalesce(v_price, 0)
      )
      RETURNING * INTO v_product;
    ELSE
      UPDATE public.products
      SET name = v_name,
          image_url = CASE
            WHEN jsonb_typeof(p_payload->'image_url') = 'string'
              THEN NULLIF(btrim(p_payload->>'image_url'), '')
            ELSE image_url
          END,
          purchase_price = CASE
            WHEN jsonb_typeof(p_payload->'purchase_price') = 'number'
              THEN v_price
            ELSE purchase_price
          END
      WHERE id = v_product.id
      RETURNING * INTO v_product;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'product_name_conflict', 'http_status', 409);
  END;

  v_result := jsonb_build_object(
    'product_id', v_product.id,
    'modrator_product_id', v_remote_id,
    'created', v_created,
    'event', v_event,
    'http_status', CASE WHEN v_created THEN 201 ELSE 200 END
  );
  INSERT INTO public.integration_inbox_events(
    user_id, installation_id, event_key, event_type, payload_hash, result
  ) VALUES (
    p_user_id, p_installation_id, v_key, v_event, p_payload_hash, v_result
  );
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_modrator_order_reference(
  p_user_id uuid,
  p_installation_id uuid,
  p_token_hash text,
  p_modrator_order_id text,
  p_order_reference text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_updated boolean := false;
BEGIN
  IF NULLIF(btrim(p_modrator_order_id), '') IS NULL
     OR length(p_modrator_order_id) > 200
     OR NULLIF(btrim(p_order_reference), '') IS NULL
     OR length(p_order_reference) > 200 THEN
    RETURN jsonb_build_object('error', 'validation_error', 'http_status', 422);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.oauth_server_tokens t
    JOIN public.oauth_server_clients c ON c.id = t.client_id
    JOIN public.integration_installations i
      ON i.client_id = t.client_id
     AND i.user_id = t.user_id
     AND i.installation_id = t.installation_id
    JOIN public.integration_apps a ON a.id = i.app_id
    WHERE t.access_token_hash = p_token_hash
      AND t.user_id = p_user_id
      AND t.installation_id = p_installation_id
      AND t.revoked_at IS NULL
      AND t.expires_at > now()
      AND 'orders:write' = ANY(t.scopes)
      AND c.name = 'Modrator'
      AND c.is_active
      AND i.environment = 'live'
      AND i.status = 'active'
      AND a.slug = 'modrator'
      AND a.is_active
  ) THEN
    RAISE EXCEPTION 'invalid_installation_authorization' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE user_id = p_user_id
    AND modrator_order_id = p_modrator_order_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'order_not_found', 'http_status', 404);
  END IF;
  IF v_order.metadata->>'installation_id' IS DISTINCT FROM p_installation_id::text THEN
    RETURN jsonb_build_object('error', 'order_installation_mismatch', 'http_status', 403);
  END IF;

  IF v_order.order_reference IS DISTINCT FROM btrim(p_order_reference) THEN
    PERFORM set_config('dafter.integration_origin', 'modrator', true);
    UPDATE public.orders
    SET order_reference = btrim(p_order_reference)
    WHERE id = v_order.id;
    v_updated := true;
  END IF;
  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'order_reference', btrim(p_order_reference),
    'updated', v_updated
  );
END;
$$;

-- Include the short reference in the existing order event; items and pickup_price remain unchanged.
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
      AND a.slug = 'kassebni'
      AND a.is_active
      AND i.status = 'active'
      AND i.scopes && array['orders:read', 'orders:write']::text[]
  LOOP
    INSERT INTO public.integration_outbox_events(
      user_id, provider, app_slug, installation_id, environment, event_type,
      aggregate_type, aggregate_id, idempotency_key, payload
    ) VALUES (
      v_order.user_id, v_installation.slug, v_installation.slug,
      v_installation.installation_id, v_installation.environment, p_event_type,
      'order', v_order.id,
      'kassebni:' || p_event_type || ':' || v_installation.installation_id::text || ':' ||
        v_order.id::text || ':' || clock_timestamp()::text || ':' || md5(v_payload::text),
      v_payload
    ) ON CONFLICT (idempotency_key) DO NOTHING;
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
     AND OLD.order_reference IS NOT DISTINCT FROM NEW.order_reference
     AND OLD.notes IS NOT DISTINCT FROM NEW.notes THEN
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_kassebni_order_snapshot(NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'order.created' ELSE 'order.updated' END);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_modrator_product_event(uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_product_event(uuid,uuid,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.set_modrator_order_reference(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_modrator_order_reference(uuid,uuid,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid,text) TO service_role;
