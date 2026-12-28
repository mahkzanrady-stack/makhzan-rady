-- Keep the legacy Modrator payload for existing integrations, but do not
-- emit it for every order. Modrator is optional and must have an active
-- installation for the order owner.

ALTER FUNCTION public.enqueue_modrator_order_status_event()
  RENAME TO enqueue_modrator_order_status_event_legacy;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP <> 'UPDATE'
     OR split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'modrator'
     OR NOT EXISTS (
       SELECT 1
       FROM public.integration_installations AS i
       JOIN public.integration_apps AS a ON a.id = i.app_id
       WHERE i.user_id = NEW.user_id
         AND i.status = 'active'
         AND a.slug = 'modrator'
     ) THEN
    RETURN NEW;
  END IF;

  PERFORM public.enqueue_modrator_order_event_for_id(
    NEW.id,
    CASE
      WHEN OLD.status IS DISTINCT FROM NEW.status
        OR OLD.return_state IS DISTINCT FROM NEW.return_state
      THEN 'order.status_changed'
      ELSE 'order.updated'
    END
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_modrator_status_outbox ON public.orders;
CREATE TRIGGER orders_modrator_status_outbox
AFTER UPDATE OF status, return_state, zone_id, customer_governorate, address, notes,
  total_amount, shipping_cost, shipping_cost_confirmed, merchant_id
ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_modrator_order_status_event();
