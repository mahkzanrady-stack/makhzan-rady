-- Order status fan-out for generic integration apps (e.g. Kassebni).
--
-- On every orders.status / return_state change, enqueue one
-- `order.status_changed` outbox event per active installation of every
-- active non-Modrator app that holds orders:read/orders:write.
-- Modrator keeps its existing `orders_modrator_status_outbox` trigger and
-- `enqueue_modrator_order_event_for_id` (untouched). The echo guard
-- (`dafter.integration_origin`) suppresses fan-out for events that
-- originated from the same app, mirroring the Modrator split_part guard.
-- No `modrator_order_id IS NOT NULL` requirement: Dafter-native and
-- Modrator-originated orders both fan out.

CREATE OR REPLACE FUNCTION public.enqueue_integration_order_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_origin_slug text;
  v_canonical text;
  v_now timestamptz;
  v_payload jsonb;
BEGIN
  IF TG_OP <> 'UPDATE'
     OR (OLD.status IS NOT DISTINCT FROM NEW.status
         AND OLD.return_state IS NOT DISTINCT FROM NEW.return_state) THEN
    RETURN NEW;
  END IF;

  v_origin_slug := split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1);
  v_canonical := public.get_order_canonical_status(NEW.status::text, NEW.return_state);
  v_now := now();

  v_payload := jsonb_build_object(
    'event', 'order.status_changed',
    'dafter_order_id', NEW.id,
    'modrator_order_id', NEW.modrator_order_id,
    'dafter_status', NEW.status::text,
    'return_state', NEW.return_state,
    'canonical_status', v_canonical,
    'occurred_at', v_now::text
  );

  INSERT INTO public.integration_outbox_events (
    user_id, provider, app_slug, installation_id, environment,
    event_type, aggregate_type, aggregate_id, idempotency_key, payload
  )
  SELECT
    NEW.user_id,
    a.slug,
    a.slug,
    i.installation_id,
    i.environment,
    'order.status_changed',
    'order',
    NEW.id,
    'order.status_changed:' || i.installation_id::text || ':' || NEW.id::text || ':' || NEW.status::text || ':' || NEW.return_state || ':' || v_now::text,
    v_payload
  FROM public.integration_installations AS i
  JOIN public.integration_apps AS a ON a.id = i.app_id
  WHERE i.user_id = NEW.user_id
    AND i.status = 'active'
    AND a.is_active = true
    AND a.slug <> 'modrator'
    AND a.slug <> v_origin_slug
    AND (i.scopes && ARRAY['orders:read', 'orders:write']::text[])
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_integration_order_status_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_integration_order_status_event() TO service_role;

DROP TRIGGER IF EXISTS orders_integration_status_outbox ON public.orders;
CREATE TRIGGER orders_integration_status_outbox
  AFTER UPDATE OF status, return_state ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enqueue_integration_order_status_event();
