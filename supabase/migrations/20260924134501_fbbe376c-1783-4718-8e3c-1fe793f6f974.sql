CREATE TABLE public.order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  old_status public.order_status,
  new_status public.order_status NOT NULL,
  old_settlement public.order_settlement_status,
  new_settlement public.order_settlement_status,
  changed_by uuid,
  reason text,
  source text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.order_status_history TO authenticated;
GRANT ALL ON public.order_status_history TO service_role;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own read" ON public.order_status_history FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE INDEX order_status_history_order_idx ON public.order_status_history(order_id, created_at);

CREATE OR REPLACE FUNCTION public.log_order_status_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.order_status_history (user_id, order_id, old_status, new_status, old_settlement, new_settlement, changed_by, reason, source)
    VALUES (NEW.user_id, NEW.id, NULL, NEW.status, NULL, NEW.settlement_status, auth.uid(), current_setting('dafter.status_reason', true), COALESCE(NULLIF(current_setting('dafter.status_source', true),''),'create_order'));
  ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.settlement_status IS DISTINCT FROM OLD.settlement_status THEN
    INSERT INTO public.order_status_history (user_id, order_id, old_status, new_status, old_settlement, new_settlement, changed_by, reason, source)
    VALUES (NEW.user_id, NEW.id, OLD.status, NEW.status, OLD.settlement_status, NEW.settlement_status, auth.uid(), NULLIF(current_setting('dafter.status_reason', true),''), COALESCE(NULLIF(current_setting('dafter.status_source', true),''),'system'));
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER orders_status_history AFTER INSERT OR UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.log_order_status_change();

CREATE TRIGGER order_status_history_immutable BEFORE UPDATE OR DELETE ON public.order_status_history
FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION public.dafter_block_history_change();

-- backfill current state as baseline (marked clearly)
INSERT INTO public.order_status_history (user_id, order_id, old_status, new_status, new_settlement, source, created_at)
SELECT user_id, id, NULL, status, settlement_status, 'baseline', occurred_at FROM public.orders;