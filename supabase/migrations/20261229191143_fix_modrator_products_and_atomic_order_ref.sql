-- Modrator product partial updates, products:write scope, and atomic order reference persistence.
-- Matching continues to use orders.modrator_order_id; order_reference is display-only.
-- Function source is patched only when every expected baseline fragment occurs exactly once.

UPDATE public.integration_apps
SET allowed_scopes = array_append(allowed_scopes, 'products:write'),
    updated_at = now()
WHERE slug = 'modrator'
  AND NOT ('products:write' = ANY(allowed_scopes));

UPDATE public.oauth_server_clients
SET allowed_scopes = array_append(allowed_scopes, 'products:write'),
    updated_at = now()
WHERE name = 'Modrator'
  AND NOT ('products:write' = ANY(allowed_scopes));

DO $migration$
DECLARE
  v_definition text;
  v_marker text;
BEGIN
  SELECT pg_get_functiondef(
    'public.apply_modrator_product_event(uuid,uuid,text,text,jsonb)'::regprocedure
  ) INTO v_definition;

  v_marker := $old$OR v_name IS NULL OR length(v_name) > 300$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_product_event name validation';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$OR (v_name IS NOT NULL AND length(v_name) > 300)$new$
  );

  v_marker := $old$    IF v_created THEN
      INSERT INTO public.products(user_id, name, modrator_product_id, image_url, purchase_price)$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_product_event create branch';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$    IF v_created THEN
      IF v_name IS NULL THEN
        RETURN jsonb_build_object('error', 'validation_error', 'missing_fields', jsonb_build_array('name'), 'http_status', 422);
      END IF;
      INSERT INTO public.products(user_id, name, modrator_product_id, image_url, purchase_price)$new$
  );

  v_marker := $old$SET name = v_name,$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_product_event update branch';
  END IF;
  v_definition := replace(v_definition, v_marker, $new$SET name = coalesce(v_name, name),$new$);
  EXECUTE v_definition;

  SELECT pg_get_functiondef(
    'public.apply_modrator_order_event(uuid,uuid,text,text,jsonb)'::regprocedure
  ) INTO v_definition;

  v_marker := $old$  v_remote text := p_payload->>'modrator_order_id';
  v_event text := p_payload->>'event';$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_order_event declaration';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$  v_remote text := p_payload->>'modrator_order_id';
  v_order_reference text := NULLIF(btrim(p_payload->>'order_reference'), '');
  v_event text := p_payload->>'event';$new$
  );

  v_marker := $old$  IF NOT EXISTS (
    SELECT 1
    FROM public.oauth_server_tokens t$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_order_event authorization section';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$  IF v_order_reference IS NOT NULL AND length(v_order_reference) > 200 THEN
    RETURN jsonb_build_object('error', 'validation_error', 'missing_fields', jsonb_build_array('order_reference'), 'http_status', 422);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.oauth_server_tokens t$new$
  );

  v_marker := $old$        notes = CASE WHEN p_payload ? 'notes'
          THEN NULLIF(btrim(p_payload->>'notes'), '') ELSE notes END,
        merchant_id = CASE$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_order_event update section';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$        notes = CASE WHEN p_payload ? 'notes'
          THEN NULLIF(btrim(p_payload->>'notes'), '') ELSE notes END,
        order_reference = CASE
          WHEN v_order_reference IS NOT NULL THEN v_order_reference
          ELSE order_reference
        END,
        merchant_id = CASE$new$
  );

  v_marker := $old$      shipping_cost_confirmed, status, modrator_order_id, idempotency_key, occurred_at,$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_order_event insert columns';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$      shipping_cost_confirmed, status, modrator_order_id, order_reference, idempotency_key, occurred_at,$new$
  );

  v_marker := $old$      v_shipping_cost_confirmed,
      v_next_status,
      v_remote,
      'modrator:' || v_remote,$old$;
  IF length(v_definition) - length(replace(v_definition, v_marker, '')) <> length(v_marker) THEN
    RAISE EXCEPTION 'unexpected apply_modrator_order_event insert values';
  END IF;
  v_definition := replace(
    v_definition,
    v_marker,
    $new$      v_shipping_cost_confirmed,
      v_next_status,
      v_remote,
      v_order_reference,
      'modrator:' || v_remote,$new$
  );
  EXECUTE v_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.apply_modrator_product_event(uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_product_event(uuid,uuid,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.apply_modrator_order_event(uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_order_event(uuid,uuid,text,text,jsonb) TO service_role;
