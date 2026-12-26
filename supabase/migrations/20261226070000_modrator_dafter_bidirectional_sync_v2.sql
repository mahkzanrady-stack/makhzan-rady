-- Modrator <-> Dafter bidirectional order sync v2.0.
-- 11 unified statuses (1:1 mapping), partial updates for
-- order.updated/order.status_changed/order.cancelled, stale_event reason,
-- transaction-local echo guard via dafter.integration_origin only.

CREATE OR REPLACE FUNCTION public.map_modrator_status_to_dafter(p_status text)
RETURNS public.order_status
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_status
    WHEN 'pending' THEN 'new'
    WHEN 'confirmed' THEN 'confirmed'
    WHEN 'review' THEN 'review'
    WHEN 'deferred' THEN 'postponed'
    WHEN 'shipped' THEN 'assigned'
    WHEN 'delivered' THEN 'delivered'
    WHEN 'partially_delivered' THEN 'partially_delivered'
    WHEN 'partially_returned' THEN 'returned_partial'
    WHEN 'returned' THEN 'returned_full'
    WHEN 'cancelled' THEN 'cancelled'
    WHEN 'redispatch' THEN 'redispatch'
    ELSE NULL
  END::public.order_status;
$$;

CREATE OR REPLACE FUNCTION public.map_dafter_status_to_modrator(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_status
    WHEN 'new' THEN 'pending'
    WHEN 'confirmed' THEN 'confirmed'
    WHEN 'review' THEN 'review'
    WHEN 'postponed' THEN 'deferred'
    WHEN 'assigned' THEN 'shipped'
    WHEN 'received' THEN 'shipped'
    WHEN 'delivered' THEN 'delivered'
    WHEN 'partially_delivered' THEN 'partially_delivered'
    WHEN 'returned_partial' THEN 'partially_returned'
    WHEN 'returned_full' THEN 'returned'
    WHEN 'cancelled' THEN 'cancelled'
    WHEN 'redispatch' THEN 'redispatch'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.apply_modrator_order_event(
  p_user_id uuid,
  p_installation_id uuid,
  p_token_hash text,
  p_payload_hash text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_receipt public.integration_inbox_events%ROWTYPE;
  v_key text := p_payload->>'idempotency_key';
  v_remote text := p_payload->>'modrator_order_id';
  v_event text := p_payload->>'event';
  v_occurred timestamptz := coalesce(NULLIF(btrim(p_payload->>'occurred_at'), '')::timestamptz, now());
  v_customer uuid;
  v_merchant uuid;
  v_zone uuid;
  v_product uuid;
  v_variant uuid;
  v_item jsonb;
  v_items jsonb := '[]'::jsonb;
  v_result jsonb;
  v_cost numeric;
  v_cost_price numeric;
  v_unit_price numeric;
  v_quantity numeric;
  v_total_price numeric;
  v_items_subtotal numeric;
  v_shipping_fee numeric;
  v_total_cod numeric;
  v_shipping_cost_confirmed boolean;
  v_existing boolean;
  v_prior timestamptz;
  v_governorate text;
  v_region text;
  v_missing_fields text[] := ARRAY[]::text[];
  v_entry_value jsonb;
  v_entry_ord bigint;
  v_customer_obj jsonb := p_payload->'customer';
  v_financials_obj jsonb := p_payload->'financials';
  v_raw_status text := NULLIF(btrim(p_payload->>'status'), '');
  v_has_status boolean := (p_payload ? 'status') AND NULLIF(btrim(p_payload->>'status'), '') IS NOT NULL;
  v_next_status public.order_status;
  v_next_status_text text;
  v_has_items boolean := (p_payload ? 'items')
    AND jsonb_typeof(p_payload->'items') = 'array'
    AND jsonb_array_length(p_payload->'items') > 0;
  v_new_shipping_cost numeric;
  v_new_shipping_confirmed boolean;
  v_invalid_item boolean := false;
BEGIN
  IF v_key IS NULL OR length(v_key) NOT BETWEEN 1 AND 200
     OR NULLIF(btrim(v_remote), '') IS NULL OR length(v_remote) > 200
     OR v_occurred IS NULL THEN
    RAISE EXCEPTION 'invalid_event_identity';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.oauth_server_tokens t
    JOIN public.oauth_server_clients c ON c.id = t.client_id
    JOIN public.dafter_modrator_installations i
      ON i.client_id = t.client_id
     AND i.user_id = t.user_id
     AND i.installation_id = t.installation_id
    WHERE t.access_token_hash = p_token_hash
      AND t.user_id = p_user_id
      AND t.installation_id = p_installation_id
      AND t.revoked_at IS NULL
      AND t.expires_at > now()
      AND 'orders:write' = ANY(t.scopes)
      AND c.name = 'Modrator'
      AND c.is_active
      AND i.status = 'active'
  ) THEN
    RAISE EXCEPTION 'invalid_installation_authorization' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':' || p_installation_id::text || ':' || v_key, 0)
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

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':order:' || v_remote, 0));
  SELECT * INTO v_order
  FROM public.orders
  WHERE user_id = p_user_id
    AND modrator_order_id = v_remote
  FOR UPDATE;
  v_existing := FOUND;

  IF v_existing AND v_order.metadata->>'installation_id' IS DISTINCT FROM p_installation_id::text THEN
    RETURN jsonb_build_object('error', 'order_installation_mismatch', 'http_status', 403);
  END IF;
  IF v_existing THEN
    v_prior := NULLIF(
      coalesce(
        v_order.metadata->>'modrator_occurred_at',
        v_order.metadata->>'occurred_at',
        v_order.occurred_at::text
      ),
      ''
    )::timestamptz;
  END IF;

  IF v_existing AND v_event = 'order.created' THEN
    v_result := jsonb_build_object(
      'order_id', v_order.id,
      'order_no', v_order.order_no,
      'updated', false,
      'duplicate', true
    );
  ELSIF v_existing AND v_prior IS NOT NULL AND v_occurred <= v_prior THEN
    v_result := jsonb_build_object(
      'order_id', v_order.id,
      'order_no', v_order.order_no,
      'updated', false,
      'reason', 'stale_event'
    );
  ELSIF v_event IN ('order.updated', 'order.status_changed', 'order.cancelled') THEN
    IF NOT v_existing THEN
      RETURN jsonb_build_object('error', 'order_not_found', 'http_status', 404);
    END IF;

    IF v_has_status THEN
      v_next_status := public.map_modrator_status_to_dafter(v_raw_status);
      IF v_next_status IS NULL THEN
        RETURN jsonb_build_object(
          'error', 'validation_error',
          'missing_fields', jsonb_build_array('status'),
          'http_status', 422
        );
      END IF;
    END IF;
    IF v_event = 'order.cancelled' THEN
      v_next_status := 'cancelled';
    END IF;
    IF v_next_status IS NULL THEN
      v_next_status := v_order.status;
    END IF;
    v_next_status_text := v_next_status::text;

    v_missing_fields := ARRAY[]::text[];
    v_invalid_item := false;
    IF v_has_items THEN
      FOR v_entry_value, v_entry_ord IN
        SELECT elem, ord
        FROM jsonb_array_elements(p_payload->'items') WITH ORDINALITY AS t(elem, ord)
      LOOP
        IF NULLIF(btrim(v_entry_value->>'modrator_product_id'), '') IS NULL THEN
          v_missing_fields := v_missing_fields
            || ('items[' || (v_entry_ord - 1)::text || '].modrator_product_id');
        END IF;
        IF (v_entry_value ? 'quantity' AND jsonb_typeof(v_entry_value->'quantity') NOT IN ('number', 'null'))
           OR (v_entry_value ? 'unit_price' AND jsonb_typeof(v_entry_value->'unit_price') NOT IN ('number', 'null'))
           OR (v_entry_value ? 'cost_price' AND jsonb_typeof(v_entry_value->'cost_price') NOT IN ('number', 'null'))
           OR (v_entry_value ? 'total_price' AND jsonb_typeof(v_entry_value->'total_price') NOT IN ('number', 'null')) THEN
          v_invalid_item := true;
        END IF;
      END LOOP;
    END IF;
    IF array_length(v_missing_fields, 1) > 0 THEN
      RETURN jsonb_build_object(
        'error', 'validation_error',
        'missing_fields', to_jsonb(v_missing_fields),
        'http_status', 422
      );
    END IF;
    IF v_invalid_item THEN
      RETURN jsonb_build_object('error', 'invalid_order_item', 'http_status', 422);
    END IF;

    v_new_shipping_cost := v_order.shipping_cost;
    v_new_shipping_confirmed := v_order.shipping_cost_confirmed;
    IF jsonb_typeof(v_financials_obj) = 'object' THEN
      IF v_financials_obj ? 'shipping_fee' THEN
        IF jsonb_typeof(v_financials_obj->'shipping_fee') = 'number' THEN
          v_new_shipping_cost := (v_financials_obj->>'shipping_fee')::numeric;
          IF v_new_shipping_cost < 0
             OR v_new_shipping_cost::text IN ('NaN', 'Infinity', '-Infinity') THEN
            RETURN jsonb_build_object('error', 'invalid_order_financials', 'http_status', 422);
          END IF;
          v_new_shipping_confirmed := true;
        ELSIF jsonb_typeof(v_financials_obj->'shipping_fee') = 'null' THEN
          v_new_shipping_cost := 0;
          v_new_shipping_confirmed := false;
        END IF;
      END IF;
      IF (v_financials_obj ? 'shipping_cost_confirmed')
         AND jsonb_typeof(v_financials_obj->'shipping_cost_confirmed') = 'boolean'
         AND NOT (v_financials_obj->>'shipping_cost_confirmed')::boolean
         AND NOT ((v_financials_obj ? 'shipping_fee')
                  AND jsonb_typeof(v_financials_obj->'shipping_fee') = 'number') THEN
        v_new_shipping_confirmed := false;
      END IF;
    END IF;

    v_items_subtotal := v_order.total_amount;
    IF jsonb_typeof(v_financials_obj) = 'object' THEN
      IF jsonb_typeof(v_financials_obj->'items_subtotal') = 'number' THEN
        v_items_subtotal := (v_financials_obj->>'items_subtotal')::numeric;
      ELSIF jsonb_typeof(v_financials_obj->'total_cod_amount') = 'number' THEN
        v_items_subtotal := greatest(
          (v_financials_obj->>'total_cod_amount')::numeric - v_new_shipping_cost, 0);
      END IF;
    END IF;
    IF v_items_subtotal < 0 OR v_items_subtotal::text IN ('NaN', 'Infinity', '-Infinity') THEN
      RETURN jsonb_build_object('error', 'invalid_order_financials', 'http_status', 422);
    END IF;

    IF (p_payload ? 'delivery_zone_id')
       AND NULLIF(btrim(p_payload->>'delivery_zone_id'), '') IS NOT NULL THEN
      BEGIN
        v_zone := NULLIF(btrim(p_payload->>'delivery_zone_id'), '')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RETURN jsonb_build_object('error', 'delivery_zone_not_found', 'http_status', 422);
      END;
      IF NOT EXISTS (
        SELECT 1
        FROM public.delivery_zones
        WHERE id = v_zone
          AND user_id = p_user_id
          AND is_active
      ) THEN
        RETURN jsonb_build_object('error', 'delivery_zone_not_found', 'http_status', 422);
      END IF;
    END IF;

    v_merchant := NULL;
    IF NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '') IS NOT NULL THEN
      SELECT id INTO v_merchant
      FROM public.beneficiaries
      WHERE user_id = p_user_id
        AND kind = 'supplier'
        AND modrator_merchant_id = NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '')
      ORDER BY created_at, id
      LIMIT 1;
      IF v_merchant IS NULL THEN
        INSERT INTO public.beneficiaries(user_id, kind, name, phone, modrator_merchant_id)
        VALUES (
          p_user_id,
          'supplier',
          coalesce(
            NULLIF(btrim(p_payload->'merchant'->>'name'), ''),
            NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '')
          ),
          NULLIF(btrim(p_payload->'merchant'->>'phone'), ''),
          NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '')
        ) RETURNING id INTO v_merchant;
      END IF;
    END IF;

    v_items := '[]'::jsonb;
    IF v_has_items THEN
      FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
        v_product := NULL;
        v_variant := NULL;
        v_cost := NULL;
        v_unit_price := coalesce(NULLIF(btrim(v_item->>'unit_price'), '')::numeric, 0);
        v_cost_price := NULLIF(btrim(v_item->>'cost_price'), '')::numeric;
        v_quantity := coalesce(NULLIF(btrim(v_item->>'quantity'), '')::numeric, 1);
        IF NULLIF(btrim(v_item->>'dafter_product_id'), '') IS NOT NULL THEN
          SELECT id, purchase_price
          INTO v_product, v_cost
          FROM public.products
          WHERE id = NULLIF(btrim(v_item->>'dafter_product_id'), '')::uuid
            AND user_id = p_user_id
            AND is_active;
          IF v_product IS NULL THEN
            RAISE EXCEPTION 'product_mapping_not_found';
          END IF;
        ELSIF NULLIF(btrim(v_item->>'modrator_product_id'), '') IS NOT NULL THEN
          SELECT id, purchase_price
          INTO v_product, v_cost
          FROM public.products
          WHERE modrator_product_id = NULLIF(btrim(v_item->>'modrator_product_id'), '')
            AND user_id = p_user_id
            AND is_active;
        END IF;

        IF v_product IS NULL
           AND NULLIF(btrim(v_item->>'name'), '') IS NOT NULL THEN
          IF (
            SELECT count(*)
            FROM public.products
            WHERE user_id = p_user_id
              AND is_active
              AND lower(btrim(name)) = lower(btrim(v_item->>'name'))
          ) > 1 THEN
            RAISE EXCEPTION 'ambiguous_product_name';
          END IF;
          SELECT id, purchase_price
          INTO v_product, v_cost
          FROM public.products
          WHERE user_id = p_user_id
            AND is_active
            AND lower(btrim(name)) = lower(btrim(v_item->>'name'));
        END IF;

        v_cost_price := coalesce(v_cost_price, v_cost, 0);
        IF v_product IS NULL THEN
          INSERT INTO public.products(
            user_id, name, unit, opening_stock, purchase_price, sale_price, modrator_product_id
          ) VALUES (
            p_user_id,
            coalesce(
              NULLIF(btrim(v_item->>'name'), ''),
              'منتج Modrator (' || NULLIF(btrim(v_item->>'modrator_product_id'), '') || ')'
            ),
            'قطعة',
            0,
            coalesce(v_cost_price, 0),
            coalesce(v_unit_price, 0),
            NULLIF(btrim(v_item->>'modrator_product_id'), '')
          ) RETURNING id, purchase_price INTO v_product, v_cost;
          v_cost_price := coalesce(v_cost_price, v_cost, 0);
        END IF;

        IF NULLIF(btrim(v_item->>'dafter_variant_id'), '') IS NOT NULL THEN
          SELECT id INTO v_variant
          FROM public.product_variants
          WHERE id = NULLIF(btrim(v_item->>'dafter_variant_id'), '')::uuid
            AND product_id = v_product
            AND user_id = p_user_id
            AND is_active;
          IF v_variant IS NULL THEN
            RAISE EXCEPTION 'variant_mapping_not_found';
          END IF;
        ELSIF NULLIF(btrim(v_item->>'modrator_variant_id'), '') IS NOT NULL THEN
          SELECT id INTO v_variant
          FROM public.product_variants
          WHERE modrator_variant_id = NULLIF(btrim(v_item->>'modrator_variant_id'), '')
            AND product_id = v_product
            AND user_id = p_user_id
            AND is_active;
          IF v_variant IS NULL THEN
            INSERT INTO public.product_variants(
              user_id, product_id, name, sale_price, purchase_price, modrator_variant_id
            ) VALUES (
              p_user_id,
              v_product,
              coalesce(
                NULLIF(btrim(v_item->>'variant_name'), ''),
                NULLIF(btrim(v_item->>'variant_label'), ''),
                NULLIF(btrim(v_item->>'name'), ''),
                'متغير'
              ),
              v_unit_price,
              v_cost_price,
              NULLIF(btrim(v_item->>'modrator_variant_id'), '')
            ) RETURNING id INTO v_variant;
          END IF;
        END IF;

        v_total_price := coalesce(
          NULLIF(btrim(v_item->>'total_price'), '')::numeric,
          v_quantity * v_unit_price
        );
        IF v_quantity <= 0 OR v_unit_price < 0 OR coalesce(v_cost_price, 0) < 0
           OR v_total_price < 0
           OR v_quantity::text IN ('NaN', 'Infinity', '-Infinity')
           OR v_unit_price::text IN ('NaN', 'Infinity', '-Infinity')
           OR coalesce(v_cost_price, 0)::text IN ('NaN', 'Infinity', '-Infinity')
           OR v_total_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
          RETURN jsonb_build_object('error', 'invalid_order_item', 'http_status', 422);
        END IF;
        v_items := v_items || jsonb_build_array(jsonb_build_object(
          'product_id', v_product,
          'variant_id', v_variant,
          'quantity', v_quantity,
          'unit_price', v_unit_price,
          'unit_cost', coalesce(v_cost_price, 0),
          'total_price', v_total_price,
          'notes', NULLIF(btrim(v_item->>'notes'), '')
        ));
      END LOOP;
      IF jsonb_array_length(v_items) = 0 THEN
        RAISE EXCEPTION 'order_items_required';
      END IF;
    END IF;

    PERFORM set_config('dafter.integration_origin', 'modrator', true);

    IF jsonb_typeof(v_customer_obj) = 'object' THEN
      UPDATE public.beneficiaries
      SET name = CASE
            WHEN (v_customer_obj ? 'name')
             AND NULLIF(btrim(v_customer_obj->>'name'), '') IS NOT NULL
            THEN NULLIF(btrim(v_customer_obj->>'name'), '')
            ELSE name
          END,
          phone = CASE WHEN v_customer_obj ? 'phone'
            THEN NULLIF(btrim(v_customer_obj->>'phone'), '') ELSE phone END,
          alternate_phone = CASE WHEN v_customer_obj ? 'alternate_phone'
            THEN NULLIF(btrim(v_customer_obj->>'alternate_phone'), '') ELSE alternate_phone END,
          city = CASE WHEN v_customer_obj ? 'city'
            THEN NULLIF(btrim(v_customer_obj->>'city'), '') ELSE city END,
          landmark = CASE WHEN v_customer_obj ? 'landmark'
            THEN NULLIF(btrim(v_customer_obj->>'landmark'), '') ELSE landmark END,
          governorate = CASE WHEN v_customer_obj ? 'governorate'
            THEN NULLIF(btrim(v_customer_obj->>'governorate'), '') ELSE governorate END,
          region = CASE WHEN v_customer_obj ? 'region'
            THEN NULLIF(btrim(v_customer_obj->>'region'), '') ELSE region END,
          updated_at = now()
      WHERE id = v_order.beneficiary_id
        AND user_id = p_user_id;
    END IF;

    UPDATE public.orders
    SET status = CASE
          WHEN v_event = 'order.cancelled' OR v_has_status THEN v_next_status
          ELSE status
        END,
        zone_id = CASE WHEN p_payload ? 'delivery_zone_id'
          THEN NULLIF(btrim(p_payload->>'delivery_zone_id'), '')::uuid ELSE zone_id END,
        address = CASE
          WHEN jsonb_typeof(v_customer_obj) = 'object' AND (v_customer_obj ? 'address')
          THEN NULLIF(btrim(v_customer_obj->>'address'), '')
          ELSE address
        END,
        customer_governorate = CASE
          WHEN jsonb_typeof(v_customer_obj) = 'object' AND (v_customer_obj ? 'governorate')
          THEN NULLIF(btrim(v_customer_obj->>'governorate'), '')
          ELSE customer_governorate
        END,
        customer_region = CASE
          WHEN jsonb_typeof(v_customer_obj) = 'object' AND (v_customer_obj ? 'region')
          THEN NULLIF(btrim(v_customer_obj->>'region'), '')
          ELSE customer_region
        END,
        notes = CASE WHEN p_payload ? 'notes'
          THEN NULLIF(btrim(p_payload->>'notes'), '') ELSE notes END,
        merchant_id = CASE
          WHEN NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '') IS NOT NULL
          THEN v_merchant ELSE merchant_id
        END,
        shipping_cost = v_new_shipping_cost,
        shipping_cost_confirmed = v_new_shipping_confirmed,
        total_amount = v_items_subtotal,
        dispatch_status = 'update_succeeded',
        dispatch_app = 'Modrator',
        dispatch_at = now(),
        metadata = metadata || jsonb_build_object(
          'source', 'modrator',
          'installation_id', p_installation_id,
          'modrator_occurred_at', v_occurred
        ),
        updated_at = now()
    WHERE id = v_order.id
      AND user_id = p_user_id;

    IF v_has_items THEN
      DELETE FROM public.order_items
      WHERE order_id = v_order.id
        AND user_id = p_user_id;
      INSERT INTO public.order_items(
        order_id, user_id, product_id, variant_id, quantity, unit_price,
        unit_cost, total_price, notes
      )
      SELECT
        v_order.id,
        p_user_id,
        (item_value->>'product_id')::uuid,
        (item_value->>'variant_id')::uuid,
        (item_value->>'quantity')::numeric,
        (item_value->>'unit_price')::numeric,
        (item_value->>'unit_cost')::numeric,
        (item_value->>'total_price')::numeric,
        item_value->>'notes'
      FROM jsonb_array_elements(v_items) AS item_value;
    END IF;

    v_result := jsonb_build_object(
      'order_id', v_order.id,
      'order_no', v_order.order_no,
      'updated', true,
      'duplicate', false,
      'status', v_next_status_text
    );
  ELSIF v_event = 'order.created' THEN
    -- Contract v2.0: the only mandatory fields are modrator_order_id,
    -- financials.total_cod_amount (>= 0) and items[].modrator_product_id.
    IF NULLIF(btrim(v_remote), '') IS NULL THEN
      v_missing_fields := v_missing_fields || 'modrator_order_id';
    END IF;
    IF jsonb_typeof(p_payload->'financials'->'total_cod_amount') IS DISTINCT FROM 'number'
       OR (p_payload->'financials'->>'total_cod_amount')::numeric < 0 THEN
      v_missing_fields := v_missing_fields || 'financials.total_cod_amount';
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_payload->'items') = 0 THEN
      v_missing_fields := v_missing_fields || 'items';
    ELSE
      FOR v_entry_value, v_entry_ord IN
        SELECT elem, ord
        FROM jsonb_array_elements(p_payload->'items') WITH ORDINALITY AS t(elem, ord)
      LOOP
        IF NULLIF(btrim(v_entry_value->>'modrator_product_id'), '') IS NULL THEN
          v_missing_fields := v_missing_fields
            || ('items[' || (v_entry_ord - 1)::text || '].modrator_product_id');
        END IF;
      END LOOP;
    END IF;
    IF array_length(v_missing_fields, 1) > 0 THEN
      RETURN jsonb_build_object(
        'error', 'validation_error',
        'missing_fields', to_jsonb(v_missing_fields),
        'http_status', 422
      );
    END IF;

    IF v_has_status THEN
      v_next_status := public.map_modrator_status_to_dafter(v_raw_status);
      IF v_next_status IS NULL THEN
        RETURN jsonb_build_object(
          'error', 'validation_error',
          'missing_fields', jsonb_build_array('status'),
          'http_status', 422
        );
      END IF;
    ELSE
      v_next_status := 'new';
    END IF;
    v_next_status_text := v_next_status::text;

    v_total_cod := NULLIF(btrim(p_payload->'financials'->>'total_cod_amount'), '')::numeric;
    v_shipping_fee := coalesce(
      NULLIF(btrim(p_payload->'financials'->>'shipping_fee'), '')::numeric,
      0
    );
    v_items_subtotal := coalesce(
      NULLIF(btrim(p_payload->'financials'->>'items_subtotal'), '')::numeric,
      greatest(v_total_cod - v_shipping_fee, 0)
    );
    IF v_total_cod < 0 OR v_shipping_fee < 0 OR v_items_subtotal < 0
       OR v_total_cod::text IN ('NaN', 'Infinity', '-Infinity')
       OR v_shipping_fee::text IN ('NaN', 'Infinity', '-Infinity')
       OR v_items_subtotal::text IN ('NaN', 'Infinity', '-Infinity') THEN
      RETURN jsonb_build_object('error', 'invalid_order_financials', 'http_status', 422);
    END IF;
    v_shipping_cost_confirmed :=
      NULLIF(btrim(p_payload->'financials'->>'shipping_fee'), '') IS NOT NULL
      AND (p_payload->'financials' ? 'shipping_fee');

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
      v_quantity := coalesce(NULLIF(btrim(v_item->>'quantity'), '')::numeric, 1);
      v_unit_price := coalesce(NULLIF(btrim(v_item->>'unit_price'), '')::numeric, 0);
      v_cost_price := NULLIF(btrim(v_item->>'cost_price'), '')::numeric;
      v_total_price := coalesce(
        NULLIF(btrim(v_item->>'total_price'), '')::numeric,
        v_quantity * v_unit_price
      );
      IF v_quantity <= 0 OR v_unit_price < 0 OR coalesce(v_cost_price, 0) < 0
         OR v_total_price < 0
         OR v_quantity::text IN ('NaN', 'Infinity', '-Infinity')
         OR v_unit_price::text IN ('NaN', 'Infinity', '-Infinity')
         OR coalesce(v_cost_price, 0)::text IN ('NaN', 'Infinity', '-Infinity')
         OR v_total_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
        RETURN jsonb_build_object('error', 'invalid_order_item', 'http_status', 422);
      END IF;
    END LOOP;

    v_zone := coalesce(
      NULLIF(btrim(p_payload->>'delivery_zone_id'), '')::uuid,
      v_order.zone_id
    );
    IF v_zone IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.delivery_zones
        WHERE id = v_zone
          AND user_id = p_user_id
          AND is_active
      ) THEN
        RETURN jsonb_build_object('error', 'delivery_zone_not_found', 'http_status', 422);
      END IF;
      SELECT g.name, z.name
      INTO v_governorate, v_region
      FROM public.delivery_zones z
      LEFT JOIN public.governorates g ON g.id = z.governorate_id
      WHERE z.id = v_zone
        AND z.user_id = p_user_id;
    END IF;
    v_governorate := coalesce(
      v_governorate,
      NULLIF(btrim(p_payload->'customer'->>'governorate'), '')
    );
    v_region := coalesce(v_region, NULLIF(btrim(p_payload->'customer'->>'region'), ''));

    IF NULLIF(btrim(p_payload->'customer'->>'phone'), '') IS NOT NULL THEN
      SELECT id INTO v_customer
      FROM public.beneficiaries
      WHERE user_id = p_user_id
        AND kind = 'customer'
        AND phone = NULLIF(btrim(p_payload->'customer'->>'phone'), '')
      ORDER BY created_at, id
      LIMIT 1
      FOR UPDATE;
    END IF;
    IF v_customer IS NULL THEN
      INSERT INTO public.beneficiaries(
        user_id, kind, name, phone, alternate_phone, city, landmark, governorate, region
      ) VALUES (
        p_user_id,
        'customer',
        coalesce(NULLIF(btrim(p_payload->'customer'->>'name'), ''), 'عميل Modrator'),
        NULLIF(btrim(p_payload->'customer'->>'phone'), ''),
        NULLIF(btrim(p_payload->'customer'->>'alternate_phone'), ''),
        NULLIF(btrim(p_payload->'customer'->>'city'), ''),
        NULLIF(btrim(p_payload->'customer'->>'landmark'), ''),
        v_governorate,
        v_region
      ) RETURNING id INTO v_customer;
    ELSE
      UPDATE public.beneficiaries
      SET name = coalesce(NULLIF(btrim(p_payload->'customer'->>'name'), ''), name),
          alternate_phone = NULLIF(btrim(p_payload->'customer'->>'alternate_phone'), ''),
          city = NULLIF(btrim(p_payload->'customer'->>'city'), ''),
          landmark = NULLIF(btrim(p_payload->'customer'->>'landmark'), ''),
          governorate = v_governorate,
          region = v_region,
          updated_at = now()
      WHERE id = v_customer
        AND user_id = p_user_id;
    END IF;

    IF NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '') IS NOT NULL THEN
      SELECT id INTO v_merchant
      FROM public.beneficiaries
      WHERE user_id = p_user_id
        AND kind = 'supplier'
        AND modrator_merchant_id = NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '')
      ORDER BY created_at, id
      LIMIT 1;
      IF v_merchant IS NULL THEN
        INSERT INTO public.beneficiaries(user_id, kind, name, phone, modrator_merchant_id)
        VALUES (
          p_user_id,
          'supplier',
          coalesce(
            NULLIF(btrim(p_payload->'merchant'->>'name'), ''),
            NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '')
          ),
          NULLIF(btrim(p_payload->'merchant'->>'phone'), ''),
          NULLIF(btrim(p_payload->'merchant'->>'merchant_id'), '')
        ) RETURNING id INTO v_merchant;
      END IF;
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
      v_product := NULL;
      v_variant := NULL;
      v_cost := NULL;
      v_unit_price := coalesce(NULLIF(btrim(v_item->>'unit_price'), '')::numeric, 0);
      v_cost_price := NULLIF(btrim(v_item->>'cost_price'), '')::numeric;
      v_quantity := coalesce(NULLIF(btrim(v_item->>'quantity'), '')::numeric, 1);
      IF NULLIF(btrim(v_item->>'dafter_product_id'), '') IS NOT NULL THEN
        SELECT id, purchase_price
        INTO v_product, v_cost
        FROM public.products
        WHERE id = NULLIF(btrim(v_item->>'dafter_product_id'), '')::uuid
          AND user_id = p_user_id
          AND is_active;
        IF v_product IS NULL THEN
          RAISE EXCEPTION 'product_mapping_not_found';
        END IF;
      ELSIF NULLIF(btrim(v_item->>'modrator_product_id'), '') IS NOT NULL THEN
        SELECT id, purchase_price
        INTO v_product, v_cost
        FROM public.products
        WHERE modrator_product_id = NULLIF(btrim(v_item->>'modrator_product_id'), '')
          AND user_id = p_user_id
          AND is_active;
      END IF;

      IF v_product IS NULL
         AND NULLIF(btrim(v_item->>'name'), '') IS NOT NULL THEN
        IF (
          SELECT count(*)
          FROM public.products
          WHERE user_id = p_user_id
            AND is_active
            AND lower(btrim(name)) = lower(btrim(v_item->>'name'))
        ) > 1 THEN
          RAISE EXCEPTION 'ambiguous_product_name';
        END IF;
        SELECT id, purchase_price
        INTO v_product, v_cost
        FROM public.products
        WHERE user_id = p_user_id
          AND is_active
          AND lower(btrim(name)) = lower(btrim(v_item->>'name'));
      END IF;

      v_cost_price := coalesce(v_cost_price, v_cost, 0);
      IF v_product IS NULL THEN
        INSERT INTO public.products(
          user_id, name, unit, opening_stock, purchase_price, sale_price, modrator_product_id
        ) VALUES (
          p_user_id,
          coalesce(
            NULLIF(btrim(v_item->>'name'), ''),
            'منتج Modrator (' || NULLIF(btrim(v_item->>'modrator_product_id'), '') || ')'
          ),
          'قطعة',
          0,
          coalesce(v_cost_price, 0),
          coalesce(v_unit_price, 0),
          NULLIF(btrim(v_item->>'modrator_product_id'), '')
        ) RETURNING id, purchase_price INTO v_product, v_cost;
        v_cost_price := coalesce(v_cost_price, v_cost, 0);
      END IF;

      IF NULLIF(btrim(v_item->>'dafter_variant_id'), '') IS NOT NULL THEN
        SELECT id INTO v_variant
        FROM public.product_variants
        WHERE id = NULLIF(btrim(v_item->>'dafter_variant_id'), '')::uuid
          AND product_id = v_product
          AND user_id = p_user_id
          AND is_active;
        IF v_variant IS NULL THEN
          RAISE EXCEPTION 'variant_mapping_not_found';
        END IF;
      ELSIF NULLIF(btrim(v_item->>'modrator_variant_id'), '') IS NOT NULL THEN
        SELECT id INTO v_variant
        FROM public.product_variants
        WHERE modrator_variant_id = NULLIF(btrim(v_item->>'modrator_variant_id'), '')
          AND product_id = v_product
          AND user_id = p_user_id
          AND is_active;
        IF v_variant IS NULL THEN
          INSERT INTO public.product_variants(
            user_id, product_id, name, sale_price, purchase_price, modrator_variant_id
          ) VALUES (
            p_user_id,
            v_product,
            coalesce(
              NULLIF(btrim(v_item->>'variant_name'), ''),
              NULLIF(btrim(v_item->>'variant_label'), ''),
              NULLIF(btrim(v_item->>'name'), ''),
              'متغير'
            ),
            v_unit_price,
            v_cost_price,
            NULLIF(btrim(v_item->>'modrator_variant_id'), '')
          ) RETURNING id INTO v_variant;
        END IF;
      END IF;

      v_total_price := coalesce(
        NULLIF(btrim(v_item->>'total_price'), '')::numeric,
        v_quantity * v_unit_price
      );
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', v_product,
        'variant_id', v_variant,
        'quantity', v_quantity,
        'unit_price', v_unit_price,
        'unit_cost', coalesce(v_cost_price, 0),
        'total_price', v_total_price,
        'notes', NULLIF(btrim(v_item->>'notes'), '')
      ));
    END LOOP;

    IF jsonb_array_length(v_items) = 0 THEN
      RAISE EXCEPTION 'order_items_required';
    END IF;
    PERFORM set_config('dafter.integration_origin', 'modrator', true);
    INSERT INTO public.orders(
      user_id, beneficiary_id, merchant_id, zone_id, customer_governorate,
      customer_region, address, notes, total_amount, shipping_cost,
      shipping_cost_confirmed, status, modrator_order_id, idempotency_key, occurred_at,
      dispatch_status, dispatch_app, dispatch_at, metadata
    ) VALUES (
      p_user_id,
      v_customer,
      v_merchant,
      v_zone,
      v_governorate,
      v_region,
      NULLIF(btrim(p_payload->'customer'->>'address'), ''),
      NULLIF(btrim(p_payload->>'notes'), ''),
      v_items_subtotal,
      v_shipping_fee,
      v_shipping_cost_confirmed,
      v_next_status,
      v_remote,
      'modrator:' || v_remote,
      v_occurred,
      'send_succeeded',
      'Modrator',
      now(),
      jsonb_build_object(
        'source', 'modrator',
        'installation_id', p_installation_id,
        'modrator_occurred_at', v_occurred
      )
    ) RETURNING * INTO v_order;

    INSERT INTO public.order_items(
      order_id, user_id, product_id, variant_id, quantity, unit_price,
      unit_cost, total_price, notes
    )
    SELECT
      v_order.id,
      p_user_id,
      (item_value->>'product_id')::uuid,
      (item_value->>'variant_id')::uuid,
      (item_value->>'quantity')::numeric,
      (item_value->>'unit_price')::numeric,
      (item_value->>'unit_cost')::numeric,
      (item_value->>'total_price')::numeric,
      item_value->>'notes'
    FROM jsonb_array_elements(v_items) AS item_value;

    v_result := jsonb_build_object(
      'order_id', v_order.id,
      'order_no', v_order.order_no,
      'updated', false,
      'duplicate', false,
      'status', v_next_status_text
    );
  ELSE
    RAISE EXCEPTION 'unsupported_event_type';
  END IF;

  IF v_order.id IS NOT NULL
     AND coalesce(v_result->>'reason', '') <> 'stale_event'
     AND NOT coalesce((v_result->>'duplicate')::boolean, false) THEN
    PERFORM set_config('dafter.integration_origin', 'modrator', true);
    UPDATE public.orders
    SET metadata = metadata || jsonb_build_object(
      'installation_id', p_installation_id,
      'modrator_occurred_at', v_occurred
    )
    WHERE id = v_order.id
      AND user_id = p_user_id;
  END IF;

  INSERT INTO public.integration_inbox_events(
    user_id, installation_id, event_key, event_type, payload_hash, order_id, result
  ) VALUES (
    p_user_id, p_installation_id, v_key, v_event, p_payload_hash, v_order.id, v_result
  );
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_event_for_id(
  p_order_id uuid,
  p_event_type text DEFAULT 'order.updated'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_customer public.beneficiaries%ROWTYPE;
  v_merchant public.beneficiaries%ROWTYPE;
  v_status text;
  v_mapped_status text;
  v_items jsonb;
  v_collected numeric := 0;
  v_now timestamptz := now();
  v_now_text text;
  v_payload jsonb;
  v_shipping_fee numeric;
BEGIN
  IF coalesce(current_setting('dafter.integration_origin', true), '') = 'modrator' THEN
    RETURN;
  END IF;
  IF p_order_id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_order.modrator_order_id IS NULL THEN
    RETURN;
  END IF;
  v_status := CASE
    WHEN v_order.return_state = 'pending_full' THEN 'returned_full'
    WHEN v_order.return_state = 'pending_partial' THEN 'returned_partial'
    ELSE v_order.status::text
  END;
  v_mapped_status := public.map_dafter_status_to_modrator(v_status);
  IF v_mapped_status IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_customer FROM public.beneficiaries WHERE id = v_order.beneficiary_id;
  IF v_order.merchant_id IS NOT NULL THEN
    SELECT * INTO v_merchant FROM public.beneficiaries WHERE id = v_order.merchant_id;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'modrator_product_id', coalesce(nullif(btrim(p.modrator_product_id), ''), p.id::text),
        'modrator_variant_id', pv.modrator_variant_id,
        'dafter_product_id', p.id,
        'dafter_variant_id', oi.variant_id,
        'name', p.name,
        'quantity', oi.quantity,
        'unit_price', oi.unit_price,
        'cost_price', oi.unit_cost,
        'total_price', oi.total_price,
        'notes', oi.notes
      )
      ORDER BY oi.created_at, oi.id
    ),
    '[]'::jsonb
  ) INTO v_items
  FROM public.order_items oi
  JOIN public.products p ON p.id = oi.product_id
  LEFT JOIN public.product_variants pv ON pv.id = oi.variant_id
  WHERE oi.order_id = v_order.id
    AND oi.user_id = v_order.user_id;

  SELECT coalesce(sum(odi.value), 0) INTO v_collected
  FROM public.order_delivery_items odi
  JOIN public.order_deliveries od ON od.id = odi.delivery_id
  WHERE od.order_id = v_order.id;

  v_shipping_fee := CASE
    WHEN coalesce(v_order.shipping_cost_confirmed, false) THEN v_order.shipping_cost
    ELSE NULL
  END;
  v_now_text := v_now::text;
  v_payload := jsonb_build_object(
    'event', p_event_type,
    'event_type', p_event_type,
    'modrator_order_id', v_order.modrator_order_id,
    'status', v_mapped_status,
    'dafter_status', v_status,
    'shipping_fee', v_shipping_fee,
    'shipping_cost_confirmed', coalesce(v_order.shipping_cost_confirmed, false),
    'financials', jsonb_build_object(
      'items_subtotal', v_order.total_amount,
      'shipping_fee', v_shipping_fee,
      'total_cod_amount', v_order.total_amount + coalesce(v_shipping_fee, 0)
    ),
    'customer', jsonb_build_object(
      'name', v_customer.name,
      'phone', v_customer.phone,
      'alternate_phone', v_customer.alternate_phone,
      'city', v_customer.city,
      'landmark', v_customer.landmark,
      'governorate', v_customer.governorate,
      'region', v_customer.region,
      'address', v_order.address
    ),
    'merchant', CASE WHEN v_order.merchant_id IS NOT NULL THEN jsonb_build_object(
      'merchant_id', v_merchant.modrator_merchant_id,
      'name', v_merchant.name,
      'phone', v_merchant.phone
    ) ELSE NULL END,
    'delivery_zone_id', v_order.zone_id,
    'notes', v_order.notes,
    'items', v_items,
    'collected_amount', v_collected,
    'occurred_at', v_now_text
  );

  INSERT INTO public.integration_outbox_events
    (user_id, provider, event_type, aggregate_id, idempotency_key, payload)
  VALUES
    (v_order.user_id, 'modrator', p_event_type, v_order.id,
     p_event_type || ':' || v_order.id::text || ':' || v_now_text || ':' || md5(v_payload::text),
     v_payload)
  ON CONFLICT (idempotency_key) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF coalesce(current_setting('dafter.integration_origin', true), '') = 'modrator' THEN
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_modrator_order_event_for_id(
    NEW.id,
    CASE
      WHEN (OLD.status IS DISTINCT FROM NEW.status
            OR OLD.return_state IS DISTINCT FROM NEW.return_state)
      THEN 'order.status_changed'
      ELSE 'order.updated'
    END
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_item_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF coalesce(current_setting('dafter.integration_origin', true), '') = 'modrator' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM public.enqueue_modrator_order_event_for_id(OLD.order_id, 'order.updated');
    RETURN OLD;
  END IF;
  PERFORM public.enqueue_modrator_order_event_for_id(NEW.order_id, 'order.updated');
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_beneficiary_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_order_id uuid;
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF coalesce(current_setting('dafter.integration_origin', true), '') = 'modrator' THEN
    RETURN NEW;
  END IF;
  FOR v_order_id IN
    SELECT id
    FROM public.orders
    WHERE beneficiary_id = NEW.id
      AND modrator_order_id IS NOT NULL
  LOOP
    PERFORM public.enqueue_modrator_order_event_for_id(v_order_id, 'order.updated');
  END LOOP;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS orders_modrator_status_outbox ON public.orders;
CREATE TRIGGER orders_modrator_status_outbox
AFTER UPDATE OF status, return_state, zone_id, customer_governorate, customer_region,
  address, notes, total_amount, shipping_cost, shipping_cost_confirmed, merchant_id
ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_modrator_order_status_event();

DROP TRIGGER IF EXISTS order_items_modrator_outbox ON public.order_items;
CREATE TRIGGER order_items_modrator_outbox
AFTER INSERT OR UPDATE OR DELETE ON public.order_items
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_modrator_order_item_event();

DROP TRIGGER IF EXISTS beneficiaries_modrator_outbox ON public.beneficiaries;
CREATE TRIGGER beneficiaries_modrator_outbox
AFTER UPDATE OF name, phone, alternate_phone, city, landmark, governorate, region
ON public.beneficiaries
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_modrator_beneficiary_event();

REVOKE ALL ON FUNCTION public.map_modrator_status_to_dafter(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.map_modrator_status_to_dafter(text) TO service_role;
REVOKE ALL ON FUNCTION public.map_dafter_status_to_modrator(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.map_dafter_status_to_modrator(text) TO service_role;
REVOKE ALL ON FUNCTION public.apply_modrator_order_event(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_order_event(uuid, uuid, text, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_modrator_order_event_for_id(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_modrator_order_event_for_id(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_modrator_order_status_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_modrator_order_status_event() TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_modrator_order_item_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_modrator_order_item_event() TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_modrator_beneficiary_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_modrator_beneficiary_event() TO service_role;

NOTIFY pgrst, 'reload schema';
