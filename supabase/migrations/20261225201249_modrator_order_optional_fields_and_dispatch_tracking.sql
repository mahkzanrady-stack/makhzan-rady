-- Allow Modrator orders without a mapped delivery zone and persist dispatch status.
ALTER TABLE public.orders
  ALTER COLUMN zone_id DROP NOT NULL;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS dispatch_status text,
  ADD COLUMN IF NOT EXISTS dispatch_app text,
  ADD COLUMN IF NOT EXISTS dispatch_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_dispatch_status_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_dispatch_status_check
      CHECK (
        dispatch_status IS NULL
        OR dispatch_status IN ('send_succeeded', 'send_failed', 'update_succeeded', 'update_failed')
      );
  END IF;
END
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
  v_occurred timestamptz := (p_payload->>'occurred_at')::timestamptz;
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
    AND event_key = v_key;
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
      'reason', 'stale_version'
    );
  ELSIF v_event IN ('order.cancelled', 'order.status_changed') THEN
    IF NOT v_existing THEN
      RETURN jsonb_build_object('error', 'order_not_found', 'http_status', 404);
    END IF;
    IF (v_event = 'order.cancelled' OR p_payload->>'status' = 'cancelled')
       AND v_order.status IN ('new', 'postponed', 'assigned') THEN
      PERFORM set_config('dafter.integration_origin', 'modrator', true);
      UPDATE public.orders
      SET status = 'cancelled',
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
      v_result := jsonb_build_object(
        'order_id', v_order.id,
        'order_no', v_order.order_no,
        'updated', true,
        'status', 'cancelled'
      );
    ELSE
      v_result := jsonb_build_object(
        'order_id', v_order.id,
        'order_no', v_order.order_no,
        'updated', false,
        'warning', 'order_status_locked_in_dafter'
      );
    END IF;
  ELSIF v_event IN ('order.created', 'order.updated') THEN
    -- These seven values are the only mandatory business fields for create/update events.
    IF NULLIF(btrim(v_remote), '') IS NULL
       OR NULLIF(btrim(p_payload->'customer'->>'name'), '') IS NULL
       OR NULLIF(btrim(p_payload->'customer'->>'governorate'), '') IS NULL
       OR NULLIF(btrim(p_payload->'customer'->>'phone'), '') IS NULL
       OR jsonb_typeof(p_payload->'financials'->'total_cod_amount') IS DISTINCT FROM 'number' THEN
      RETURN jsonb_build_object('error', 'missing_required_order_fields', 'http_status', 422);
    END IF;
    IF (p_payload->'financials'->>'total_cod_amount')::numeric < 0 THEN
      RETURN jsonb_build_object('error', 'missing_required_order_fields', 'http_status', 422);
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' THEN
      RETURN jsonb_build_object('error', 'missing_required_order_fields', 'http_status', 422);
    END IF;
    IF jsonb_array_length(p_payload->'items') = 0 THEN
      RETURN jsonb_build_object('error', 'missing_required_order_fields', 'http_status', 422);
    END IF;
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_payload->'items') AS entry(value)
      WHERE NULLIF(btrim(entry.value->>'modrator_product_id'), '') IS NULL
         OR NULLIF(btrim(entry.value->>'name'), '') IS NULL
    ) THEN
      RETURN jsonb_build_object('error', 'missing_required_order_fields', 'http_status', 422);
    END IF;

    IF v_existing AND v_order.status NOT IN ('new', 'postponed') THEN
      v_result := jsonb_build_object(
        'order_id', v_order.id,
        'order_no', v_order.order_no,
        'updated', false,
        'warning', 'order_locked_financial_update'
      );
    ELSE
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

      SELECT id INTO v_customer
      FROM public.beneficiaries
      WHERE user_id = p_user_id
        AND kind = 'customer'
        AND phone = NULLIF(btrim(p_payload->'customer'->>'phone'), '')
      ORDER BY created_at, id
      LIMIT 1
      FOR UPDATE;
      IF v_customer IS NULL THEN
        INSERT INTO public.beneficiaries(
          user_id, kind, name, phone, alternate_phone, city, landmark, governorate, region
        ) VALUES (
          p_user_id,
          'customer',
          NULLIF(btrim(p_payload->'customer'->>'name'), ''),
          NULLIF(btrim(p_payload->'customer'->>'phone'), ''),
          NULLIF(btrim(p_payload->'customer'->>'alternate_phone'), ''),
          NULLIF(btrim(p_payload->'customer'->>'city'), ''),
          NULLIF(btrim(p_payload->'customer'->>'landmark'), ''),
          v_governorate,
          v_region
        ) RETURNING id INTO v_customer;
      ELSE
        UPDATE public.beneficiaries
        SET name = NULLIF(btrim(p_payload->'customer'->>'name'), ''),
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

        IF v_product IS NULL THEN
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
            NULLIF(btrim(v_item->>'name'), ''),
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
      IF v_existing THEN
        UPDATE public.orders
        SET beneficiary_id = v_customer,
            merchant_id = coalesce(v_merchant, merchant_id),
            zone_id = v_zone,
            address = NULLIF(btrim(p_payload->'customer'->>'address'), ''),
            notes = NULLIF(btrim(p_payload->>'notes'), ''),
            total_amount = v_items_subtotal,
            shipping_cost = v_shipping_fee,
            shipping_cost_confirmed = v_shipping_cost_confirmed,
            customer_governorate = v_governorate,
            customer_region = v_region,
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
        DELETE FROM public.order_items
        WHERE order_id = v_order.id
          AND user_id = p_user_id;
      ELSE
        INSERT INTO public.orders(
          user_id, beneficiary_id, merchant_id, zone_id, customer_governorate,
          customer_region, address, notes, total_amount, shipping_cost,
          shipping_cost_confirmed, modrator_order_id, idempotency_key, occurred_at,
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
      END IF;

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
        'updated', v_existing,
        'duplicate', false
      );
    END IF;
  ELSE
    RAISE EXCEPTION 'unsupported_event_type';
  END IF;

  IF v_order.id IS NOT NULL
     AND coalesce(v_result->>'reason', '') <> 'stale_version'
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

REVOKE ALL ON FUNCTION public.apply_modrator_order_event(uuid, uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_order_event(uuid, uuid, text, text, jsonb)
  TO service_role;

NOTIFY pgrst, 'reload schema';
