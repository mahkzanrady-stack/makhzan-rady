ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS return_state text NOT NULL DEFAULT 'none';
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS old_return_state text, ADD COLUMN IF NOT EXISTS new_return_state text;

CREATE OR REPLACE FUNCTION public.validate_order_return_state() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.return_state NOT IN ('none','pending_full','pending_partial') THEN
    RAISE EXCEPTION 'حالة مرتجع غير صحيحة: %', NEW.return_state;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_validate_order_return_state ON public.orders;
CREATE TRIGGER trg_validate_order_return_state BEFORE INSERT OR UPDATE OF return_state ON public.orders FOR EACH ROW EXECUTE FUNCTION public.validate_order_return_state();

CREATE OR REPLACE FUNCTION public.log_order_status_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.order_status_history (user_id, order_id, old_status, new_status, old_settlement, new_settlement, old_return_state, new_return_state, changed_by, reason, source)
    VALUES (NEW.user_id, NEW.id, NULL, NEW.status, NULL, NEW.settlement_status, NULL, NEW.return_state, auth.uid(), current_setting('dafter.status_reason', true), COALESCE(NULLIF(current_setting('dafter.status_source', true),''),'create_order'));
  ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.settlement_status IS DISTINCT FROM OLD.settlement_status OR NEW.return_state IS DISTINCT FROM OLD.return_state THEN
    INSERT INTO public.order_status_history (user_id, order_id, old_status, new_status, old_settlement, new_settlement, old_return_state, new_return_state, changed_by, reason, source)
    VALUES (NEW.user_id, NEW.id, OLD.status, NEW.status, OLD.settlement_status, NEW.settlement_status, OLD.return_state, NEW.return_state, auth.uid(), NULLIF(current_setting('dafter.status_reason', true),''), COALESCE(NULLIF(current_setting('dafter.status_source', true),''),'system'));
  END IF;
  RETURN NEW;
END $function$;

-- تعليم الطلب كمرتجع لم يتم استلامه بعد (لا يغيّر المخزون ولا الدفتر)
CREATE OR REPLACE FUNCTION public.dafter_set_return_state(p_order_id uuid, p_state text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_owner uuid; v_status order_status;
BEGIN
  SELECT user_id, status INTO v_owner, v_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_owner <> auth.uid() AND NOT public.is_admin() THEN RAISE EXCEPTION 'غير مسموح'; END IF;
  IF p_state <> 'none' AND v_status IN ('new','postponed','assigned','cancelled','returned_full') THEN
    RAISE EXCEPTION 'لا يمكن تعليم مرتجع على طلب بحالة %', v_status;
  END IF;
  PERFORM set_config('dafter.status_reason', COALESCE(p_reason,''), true);
  PERFORM set_config('dafter.status_source', 'manual_return_state', true);
  UPDATE public.orders SET return_state = p_state WHERE id = p_order_id;
END $$;
REVOKE ALL ON FUNCTION public.dafter_set_return_state(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dafter_set_return_state(uuid, text, text) TO authenticated;

-- عند تسجيل استلام مرتجع فعليًا تُمسح علامة "لم يتم استلامه"
CREATE OR REPLACE FUNCTION public.clear_return_state_on_return() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('dafter.status_source', 'return_received', true);
  UPDATE public.orders SET return_state = 'none' WHERE id = NEW.order_id AND return_state <> 'none';
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_clear_return_state ON public.order_returns;
CREATE TRIGGER trg_clear_return_state AFTER INSERT ON public.order_returns FOR EACH ROW EXECUTE FUNCTION public.clear_return_state_on_return();