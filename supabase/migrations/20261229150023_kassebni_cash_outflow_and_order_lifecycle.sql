-- Dafter no longer calculates operating cost; retain both data tables and all legacy functions.
DROP TRIGGER IF EXISTS money_transactions_operating_cost_recalculate ON public.money_transactions;
DROP TRIGGER IF EXISTS operations_operating_cost_recalculate ON public.operations;
DROP TRIGGER IF EXISTS order_merchant_assignments_operating_cost_recalculate ON public.order_merchant_assignments;
DROP TRIGGER IF EXISTS orders_operating_cost_recalculate ON public.orders;

-- Allow expense aggregates in the outbox.
ALTER TABLE public.integration_outbox_events
  DROP CONSTRAINT IF EXISTS integration_outbox_aggregate_entity_check;
ALTER TABLE public.integration_outbox_events
  ADD CONSTRAINT integration_outbox_aggregate_entity_check CHECK (
    ((aggregate_type = 'order') AND aggregate_id IS NOT NULL AND product_id IS NULL AND governorate_id IS NULL AND delivery_zone_id IS NULL)
    OR ((aggregate_type = 'product') AND aggregate_id IS NOT NULL AND product_id IS NOT NULL AND governorate_id IS NULL AND delivery_zone_id IS NULL)
    OR ((aggregate_type = 'governorate') AND aggregate_id IS NULL AND product_id IS NULL AND governorate_id IS NOT NULL AND delivery_zone_id IS NULL)
    OR ((aggregate_type = 'delivery_zone') AND aggregate_id IS NULL AND product_id IS NULL AND governorate_id IS NULL AND delivery_zone_id IS NOT NULL)
    OR ((aggregate_type = 'expense') AND aggregate_id IS NOT NULL AND product_id IS NULL AND governorate_id IS NULL AND delivery_zone_id IS NULL)
  );

-- Existing order snapshots and status events already include order_created_at. Keep the delete event hook installed.
DROP TRIGGER IF EXISTS orders_kassebni_delete_outbox ON public.orders;
CREATE TRIGGER orders_kassebni_delete_outbox
AFTER DELETE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.enqueue_kassebni_order_delete();

-- Emit active expenses only; emit deletion on cancel/reversal or physical deletion.
CREATE OR REPLACE FUNCTION public.enqueue_kassebni_operation_outflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rec public.operations%ROWTYPE;
  v_amount numeric;
  v_event text;
BEGIN
  IF TG_OP = 'DELETE' THEN v_rec := OLD; ELSE v_rec := NEW; END IF;
  IF v_rec.type::text <> 'expense' THEN RETURN coalesce(NEW, OLD); END IF;
  v_amount := abs(coalesce(
    (SELECT sum(ce.amount_delta) FROM public.cash_effects ce WHERE ce.operation_id = v_rec.id AND ce.amount_delta < 0),
    v_rec.paid_amount, v_rec.total_amount, 0
  ));
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (
       NEW.cancelled_at IS NOT NULL OR NEW.status::text IN ('cancelled', 'reversed', 'reversal')
     )) THEN
    v_event := 'cash_outflow.deleted';
  ELSIF TG_OP = 'INSERT' AND NEW.status::text = 'active' THEN
    v_event := 'cash_outflow.created';
  ELSIF TG_OP = 'UPDATE' AND NEW.status::text = 'active' AND (
       OLD.category IS DISTINCT FROM NEW.category
       OR OLD.reference IS DISTINCT FROM NEW.reference
       OR OLD.notes IS DISTINCT FROM NEW.notes
       OR OLD.total_amount IS DISTINCT FROM NEW.total_amount
       OR OLD.paid_amount IS DISTINCT FROM NEW.paid_amount
       OR OLD.occurred_at IS DISTINCT FROM NEW.occurred_at
       OR OLD.status IS DISTINCT FROM NEW.status
     ) THEN
    v_event := 'cash_outflow.updated';
  ELSE
    RETURN coalesce(NEW, OLD);
  END IF;
  PERFORM public.enqueue_kassebni_cash_outflow_event(
    v_rec.user_id, 'operation:' || v_rec.id::text, v_rec.id, v_event,
    v_rec.category,
    concat_ws(' - ', nullif(btrim(v_rec.reference), ''), nullif(btrim(v_rec.notes), '')),
    v_amount, v_rec.occurred_at
  );
  RETURN coalesce(NEW, OLD);
END;
$$;

-- Recreate the expense-source triggers idempotently, preserving their existing implementations.
DROP TRIGGER IF EXISTS operations_kassebni_cash_outflow_outbox ON public.operations;
CREATE TRIGGER operations_kassebni_cash_outflow_outbox
AFTER INSERT OR UPDATE OR DELETE ON public.operations
FOR EACH ROW EXECUTE FUNCTION public.enqueue_kassebni_operation_outflow();
DROP TRIGGER IF EXISTS cash_effects_kassebni_outflow_outbox ON public.cash_effects;
CREATE TRIGGER cash_effects_kassebni_outflow_outbox
AFTER INSERT OR UPDATE OR DELETE ON public.cash_effects
FOR EACH ROW EXECUTE FUNCTION public.enqueue_kassebni_cash_effect_outflow();
DROP TRIGGER IF EXISTS money_transactions_kassebni_outflow_outbox ON public.money_transactions;
CREATE TRIGGER money_transactions_kassebni_outflow_outbox
AFTER INSERT OR UPDATE OR DELETE ON public.money_transactions
FOR EACH ROW EXECUTE FUNCTION public.enqueue_kassebni_money_transaction_outflow();

REVOKE ALL ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_order_snapshot(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_integration_order_status_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_integration_order_status_event() TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_kassebni_order_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_order_delete() TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_kassebni_cash_outflow_event(uuid, text, uuid, text, text, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_kassebni_cash_outflow_event(uuid, text, uuid, text, text, text, numeric, timestamptz) TO service_role;
