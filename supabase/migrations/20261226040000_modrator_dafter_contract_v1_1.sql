-- Modrator <-> Dafter unified data-exchange contract v1.1.
-- Inbound (order.created/order.updated): only modrator_order_id,
-- financials.total_cod_amount (>= 0) and items[].modrator_product_id are mandatory.
-- Outbound (order.status_changed): five unified statuses only, items included,
-- shipping_fee sent only when shipping_cost_confirmed is true (else null + flag false).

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
    -- Contract v1.1: the only mandatory fields are modrator_order_id,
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

REVOKE ALL ON FUNCTION public.apply_modrator_order_event(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_order_event(uuid, uuid, text, text, jsonb) TO service_role;

create or replace function public.enqueue_modrator_order_status_event()
returns trigger
language plpgsql
SECURITY DEFINER
SET search_path = public
as $$
declare
  v_collected numeric := 0;
  v_status text;
  v_mapped_status text;
  v_items jsonb;
  v_payload jsonb;
begin
  if new.modrator_order_id is null then return new; end if;
  if coalesce(new.metadata->>'source', '') = 'modrator' then return new; end if;
  if tg_op <> 'UPDATE' or (old.status is not distinct from new.status and old.return_state is not distinct from new.return_state) then return new; end if;
  select coalesce(sum(odi.value), 0) into v_collected
  from public.order_delivery_items odi
  join public.order_deliveries od on od.id = odi.delivery_id
  where od.order_id = new.id;
  v_status := case
    when new.return_state = 'pending_full' then 'returned_full'
    when new.return_state = 'pending_partial' then 'returned_partial'
    else new.status::text
  end;
  v_mapped_status := case v_status
    when 'assigned' then 'in_delivery'
    when 'delivered' then 'delivered'
    when 'returned_partial' then 'partially_delivered'
    when 'returned_full' then 'returned'
    when 'cancelled' then 'cancelled'
    else null
  end;
  if v_mapped_status is null then
    return new;
  end if;
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'modrator_product_id', coalesce(nullif(btrim(p.modrator_product_id), ''), p.id::text),
        'name', p.name
      )
      order by oi.created_at, oi.id
    ),
    '[]'::jsonb
  ) into v_items
  from public.order_items oi
  join public.products p on p.id = oi.product_id
  where oi.order_id = new.id
    and oi.user_id = new.user_id;
  v_payload := jsonb_build_object(
    'event_type', 'order.status_changed',
    'modrator_order_id', new.modrator_order_id,
    'status', v_mapped_status,
    'dafter_status', v_status,
    'shipping_fee', case when coalesce(new.shipping_cost_confirmed, false) then new.shipping_cost else null end,
    'shipping_cost_confirmed', coalesce(new.shipping_cost_confirmed, false),
    'items', v_items,
    'collected_amount', v_collected,
    'occurred_at', coalesce(new.updated_at, now())
  );
  insert into public.integration_outbox_events
    (user_id, provider, event_type, aggregate_id, idempotency_key, payload)
  values
    (new.user_id, 'modrator', 'order.status_changed', new.id,
     'order-status:' || new.id::text || ':' || coalesce(new.updated_at, now())::text,
     v_payload)
  on conflict (idempotency_key) do nothing;
  return new;
end;
$$;

NOTIFY pgrst, 'reload schema';
