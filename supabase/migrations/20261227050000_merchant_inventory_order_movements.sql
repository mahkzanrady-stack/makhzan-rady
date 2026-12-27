-- Merchant inventory movements driven by order status transitions.
--
-- For orders linked to partner merchants (`order_merchant_assignments`),
-- deterministic transitions write signed rows into
-- `merchant_inventory_ledger` and enqueue a remaining-balance event
-- (`inventory.remaining_warehouse` / `inventory.remaining_agent_custody`)
-- for the originating app only when the ledger row was actually inserted.
-- Signs are exact: reserved = -qty warehouse / +qty agent_custody,
-- delivered = -qty agent_custody, returned = -qty agent_custody /
-- +qty warehouse. Any other transition writes nothing.

CREATE OR REPLACE FUNCTION public.record_merchant_inventory_on_order_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_transition text;
  v_now timestamptz := now();
  v_oma record;
  v_oi record;
  v_movements text[][]; -- [location_code, event_type, sign multiplier]
  v_movement text[];
  v_ledger_key text;
  v_ledger_id uuid;
  v_remaining_qty numeric;
  v_trader_external_id text;
  v_modrator_product_id text;
  v_event_type text;
BEGIN
  IF TG_OP <> 'UPDATE' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.order_merchant_assignments AS oma
    WHERE oma.order_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  IF NEW.status::text IN ('assigned', 'received')
     AND OLD.status::text NOT IN ('assigned', 'received', 'delivered', 'partially_delivered', 'returned_partial', 'returned_full') THEN
    v_transition := 'reserve';
    v_movements := ARRAY[
      ARRAY['warehouse', 'reserved', '-1'],
      ARRAY['agent_custody', 'reserved', '1']
    ];
  ELSIF NEW.status::text IN ('delivered', 'partially_delivered')
        AND OLD.status::text NOT IN ('delivered', 'partially_delivered') THEN
    v_transition := 'deliver';
    v_movements := ARRAY[
      ARRAY['agent_custody', 'delivered', '-1']
    ];
  ELSIF NEW.status::text IN ('returned_full', 'returned_partial', 'cancelled')
        AND OLD.status::text IN ('assigned', 'received') THEN
    v_transition := 'return';
    v_movements := ARRAY[
      ARRAY['agent_custody', 'returned', '-1'],
      ARRAY['warehouse', 'returned', '1']
    ];
  ELSE
    RETURN NEW;
  END IF;

  FOR v_oma IN
    SELECT oma.*
    FROM public.order_merchant_assignments AS oma
    WHERE oma.order_id = NEW.id
  LOOP
    FOR v_oi IN
      SELECT oi.*
      FROM public.order_items AS oi
      WHERE oi.order_id = NEW.id
    LOOP
      FOREACH v_movement SLICE 1 IN ARRAY v_movements LOOP
        v_ledger_key := 'order:' || NEW.id::text || ':' || v_transition || ':' || v_oi.id::text || ':' || v_movement[1];

        INSERT INTO public.merchant_inventory_ledger (
          user_id, app_slug, installation_id, environment, idempotency_key,
          merchant_id, product_id, variant_id, location_code, event_type,
          delta_qty, unit_cost, reference_order_id, occurred_at
        )
        VALUES (
          NEW.user_id,
          v_oma.app_slug,
          v_oma.installation_id,
          v_oma.environment,
          v_ledger_key,
          v_oma.merchant_id,
          v_oi.product_id,
          v_oi.variant_id,
          v_movement[1],
          v_movement[2],
          v_movement[3]::numeric * v_oi.quantity,
          coalesce(v_oi.unit_cost, 0),
          NEW.id,
          v_now
        )
        ON CONFLICT (user_id, app_slug, installation_id, idempotency_key) DO NOTHING
        RETURNING id INTO v_ledger_id;

        -- Only emit the remaining-balance event when the ledger row was
        -- actually inserted (idempotency replays emit nothing).
        IF v_ledger_id IS NULL THEN
          CONTINUE;
        END IF;

        SELECT coalesce(b.remaining_qty, 0) INTO v_remaining_qty
        FROM public.merchant_inventory_balances AS b
        WHERE b.user_id = NEW.user_id
          AND b.app_slug = v_oma.app_slug
          AND b.installation_id = v_oma.installation_id
          AND b.environment = v_oma.environment
          AND b.merchant_id = v_oma.merchant_id
          AND b.product_id = v_oi.product_id
          AND b.variant_id IS NOT DISTINCT FROM v_oi.variant_id
          AND b.location_code = v_movement[1];

        SELECT im.trader_external_id INTO v_trader_external_id
        FROM public.integration_merchants AS im
        WHERE im.id = v_oma.merchant_id;

        SELECT p.modrator_product_id INTO v_modrator_product_id
        FROM public.products AS p
        WHERE p.id = v_oi.product_id;

        v_event_type := CASE WHEN v_movement[1] = 'warehouse'
          THEN 'inventory.remaining_warehouse'
          ELSE 'inventory.remaining_agent_custody' END;

        INSERT INTO public.integration_outbox_events (
          user_id, provider, app_slug, installation_id, environment,
          event_type, aggregate_type, aggregate_id, idempotency_key, payload
        )
        VALUES (
          NEW.user_id,
          v_oma.app_slug,
          v_oma.app_slug,
          v_oma.installation_id,
          v_oma.environment,
          v_event_type,
          'inventory',
          v_oi.product_id,
          v_event_type || ':' || v_ledger_key,
          jsonb_build_object(
            'event', v_event_type,
            'trader_external_id', v_trader_external_id,
            'merchant_id', v_oma.merchant_id,
            'modrator_product_id', v_modrator_product_id,
            'dafter_product_id', v_oi.product_id,
            'variant_id', v_oi.variant_id,
            'location_code', v_movement[1],
            'remaining_qty', coalesce(v_remaining_qty, 0),
            'occurred_at', v_now::text
          )
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        v_ledger_id := NULL;
      END LOOP;
    END LOOP;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_merchant_inventory_on_order_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_merchant_inventory_on_order_status() TO service_role;

DROP TRIGGER IF EXISTS orders_merchant_inventory_movements ON public.orders;
CREATE TRIGGER orders_merchant_inventory_movements
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.record_merchant_inventory_on_order_status();
