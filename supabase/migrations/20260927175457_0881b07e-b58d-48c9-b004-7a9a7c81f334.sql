-- 1) Closing unit: allow an order in many closings; one row per (closing, order)
ALTER TABLE public.agent_closing_items DROP CONSTRAINT IF EXISTS agent_closing_items_order_id_key;
ALTER TABLE public.agent_closing_items ADD CONSTRAINT agent_closing_items_closing_order_key UNIQUE (closing_id, order_id);
CREATE INDEX IF NOT EXISTS agent_closing_items_order_idx ON public.agent_closing_items(order_id);

-- 2) Settlement: due only when open entries exist; held when only pending returns remain
CREATE OR REPLACE FUNCTION public.dafter_recompute_settlement(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r numeric; d numeric; rc numeric; v_settle public.order_settlement_status; v_pending boolean; v_open boolean; v_any_closed boolean;
BEGIN
  SELECT COALESCE(sum(received_qty),0), COALESCE(sum(delivered_qty),0), COALESCE(sum(returned_custody_qty),0)
    INTO r, d, rc FROM public.order_item_progress WHERE order_id = p_order_id;
  IF r = 0 OR r - d - rc > 0 THEN v_settle := 'not_due';
  ELSE
    v_open := EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = p_order_id
                        AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id));
    v_pending := EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = p_order_id AND receipt_status = 'pending_receipt');
    v_any_closed := EXISTS (SELECT 1 FROM public.agent_ledger l JOIN public.agent_closing_entries e ON e.ledger_entry_id = l.id WHERE l.order_id = p_order_id);
    IF v_open THEN v_settle := 'due';
    ELSIF v_pending THEN v_settle := 'held';
    ELSIF v_any_closed THEN v_settle := 'closed';
    ELSE v_settle := 'due';
    END IF;
  END IF;
  UPDATE public.orders SET settlement_status = v_settle,
         closed_at = CASE WHEN v_settle = 'closed' THEN COALESCE(closed_at, now()) ELSE NULL END
   WHERE id = p_order_id AND settlement_status IS DISTINCT FROM v_settle;
END $$;
REVOKE EXECUTE ON FUNCTION public.dafter_recompute_settlement(uuid) FROM public, anon, authenticated;

-- Any new order-linked ledger entry re-evaluates the order (e.g. payment/adjustment on a closed order)
CREATE OR REPLACE FUNCTION public.trg_ledger_recompute_settlement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public.dafter_recompute_settlement(NEW.order_id);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.trg_ledger_recompute_settlement() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ledger_recompute_settlement ON public.agent_ledger;
CREATE TRIGGER trg_ledger_recompute_settlement AFTER INSERT ON public.agent_ledger
  FOR EACH ROW WHEN (NEW.order_id IS NOT NULL) EXECUTE FUNCTION public.trg_ledger_recompute_settlement();

-- 3) Order status + automatic pending-return flag
CREATE OR REPLACE FUNCTION public.dafter_refresh_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE q numeric; r numeric; d numeric; rc numeric; rd numeric; rem numeric; v_status public.order_status;
  v_pend_qty numeric; v_rstate text; v_cur text;
BEGIN
  SELECT COALESCE(sum(quantity),0), COALESCE(sum(received_qty),0), COALESCE(sum(delivered_qty),0),
         COALESCE(sum(returned_custody_qty),0), COALESCE(sum(returned_delivered_qty),0)
    INTO q, r, d, rc, rd FROM public.order_item_progress WHERE order_id = p_order_id;
  IF r = 0 THEN RETURN; END IF;
  rem := r - d - rc;
  IF rem = 0 AND (rc + rd) >= q THEN v_status := 'returned_full';
  ELSIF rem = 0 AND (rc + rd) > 0 THEN v_status := 'returned_partial';
  ELSIF rem = 0 THEN v_status := 'delivered';
  ELSIF d > 0 THEN v_status := 'partially_delivered';
  ELSIF rc > 0 THEN v_status := 'returned_partial';
  ELSE v_status := 'received';
  END IF;
  UPDATE public.orders SET status = v_status, is_postponed = CASE WHEN rem = 0 THEN false ELSE is_postponed END WHERE id = p_order_id;

  -- returns recorded but not yet received: flag them so status never implies they are back
  SELECT COALESCE(sum(ri.quantity),0) INTO v_pend_qty
    FROM public.order_return_items ri JOIN public.order_returns rt ON rt.id = ri.return_id
   WHERE rt.order_id = p_order_id AND rt.receipt_status = 'pending_receipt';
  SELECT return_state INTO v_cur FROM public.orders WHERE id = p_order_id;
  IF v_pend_qty > 0 THEN
    v_rstate := CASE WHEN v_pend_qty >= q THEN 'pending_full' ELSE 'pending_partial' END;
  ELSIF v_cur IN ('pending_full','pending_partial') AND EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = p_order_id) THEN
    v_rstate := 'none';
  ELSE
    v_rstate := v_cur; -- keep a manual flag when no return has been recorded yet
  END IF;
  IF v_rstate IS DISTINCT FROM v_cur THEN
    PERFORM set_config('dafter.status_source', 'system', true);
    UPDATE public.orders SET return_state = v_rstate WHERE id = p_order_id;
  END IF;
  PERFORM public.dafter_recompute_settlement(p_order_id);
END $function$;
REVOKE EXECUTE ON FUNCTION public.dafter_refresh_order(uuid) FROM public, anon, authenticated;

-- Receiving a return refreshes the whole order (status flag + settlement)
CREATE OR REPLACE FUNCTION public.dafter_receive_return(p_return_id uuid, p_idempotency_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_user uuid := auth.uid(); rt public.order_returns%ROWTYPE; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  SELECT * INTO rt FROM public.order_returns WHERE id = p_return_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المرتجع غير موجود'; END IF;
  IF rt.receipt_status = 'received' THEN RETURN rt.id; END IF;
  PERFORM 1 FROM public.orders WHERE id = rt.order_id FOR UPDATE;
  UPDATE public.order_returns SET receipt_status = 'received', received_at = v_now, received_by = v_user, receive_idempotency_key = p_idempotency_key WHERE id = rt.id;
  PERFORM public.dafter_post_return_effects(rt.id, v_now);
  PERFORM public.dafter_refresh_order(rt.order_id);
  RETURN rt.id;
END $$;
REVOKE EXECUTE ON FUNCTION public.dafter_receive_return(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dafter_receive_return(uuid, text) TO authenticated;

-- 4) Preview: open entries of selected due orders (+ non-order entries); full/partial from the return itself
CREATE OR REPLACE FUNCTION public.dafter_closing_preview(p_agent_id uuid, p_order_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_user uuid := auth.uid(); r jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  WITH inc AS (
    SELECT l.*, l.entry_type::text AS et,
      CASE WHEN l.return_id IS NULL THEN NULL
           ELSE (SELECT COALESCE(sum(ri.quantity),0) FROM public.order_return_items ri WHERE ri.return_id = l.return_id)
                >= (SELECT COALESCE(sum(oi.quantity),0) FROM public.order_items oi WHERE oi.order_id = l.order_id)
      END AS is_full_return
      FROM public.agent_ledger l
      LEFT JOIN public.orders o ON o.id = l.order_id
     WHERE l.agent_id = p_agent_id
       AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
       AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND o.settlement_status = 'due'))
  ), closed AS (
    SELECT COALESCE(sum(l.amount),0) s FROM public.agent_ledger l
     WHERE l.agent_id = p_agent_id AND EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
  ), pend AS (
    SELECT COALESCE(sum(return_value),0) v, count(*) c FROM public.order_returns WHERE agent_id = p_agent_id AND receipt_status = 'pending_receipt'
  )
  SELECT jsonb_build_object(
    'carried_balance', (SELECT s FROM closed),
    'orders_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='receipt_value'),0),
    'orders_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE et='receipt_shipping'),0),
    'returns_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value'),0),
    'returns_full_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND is_full_return),0),
    'returns_partial_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND NOT COALESCE(is_full_return,false)),0),
    'returns_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_shipping'),0),
    'sender_shipping_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_shipping' AND amount < 0),0),
    'agent_return_shipping_share', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_shipping' AND amount > 0),0),
    'adjustments_total', COALESCE((SELECT sum(amount) FROM inc WHERE et IN ('discount','penalty','adjustment','settlement')),0),
    'discounts_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='discount'),0),
    'penalties_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='penalty'),0),
    'manual_adjustments_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='adjustment'),0),
    'other_settlements_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='settlement'),0),
    'payments_total', COALESCE((SELECT sum(amount) FROM inc WHERE et IN ('payment_in','payment_out')),0),
    'payments_in_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='payment_in'),0),
    'payments_out_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='payment_out'),0),
    'entries_count', (SELECT count(*) FROM inc),
    'pending_returns_value', (SELECT v FROM pend),
    'pending_returns_count', (SELECT c FROM pend),
    'total_due', (SELECT s FROM closed) + COALESCE((SELECT sum(amount) FROM inc),0)
  ) INTO r;
  RETURN r;
END $function$;

-- 5) Create closing at ledger-entry level
CREATE OR REPLACE FUNCTION public.dafter_create_closing(p_agent_id uuid, p_order_ids uuid[], p_settled_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_user uuid := auth.uid(); v_id uuid; v_oid uuid; o public.orders%ROWTYPE; pv jsonb; v_due numeric;
  v_settled numeric := COALESCE(p_settled_amount,0); v_pay uuid; v_led uuid; v_now timestamptz := now(); v_dir public.agent_payment_direction;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  SELECT id INTO v_id FROM public.agent_closings WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF v_settled < 0 THEN RAISE EXCEPTION 'المبلغ المسدد لا يكون سالبًا'; END IF;
  FOREACH v_oid IN ARRAY COALESCE(p_order_ids,'{}') LOOP
    SELECT * INTO o FROM public.orders WHERE id = v_oid AND user_id = v_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'طلب غير موجود'; END IF;
    IF o.agent_id IS DISTINCT FROM p_agent_id THEN RAISE EXCEPTION 'الطلب رقم % لا يخص هذا المندوب', o.order_no; END IF;
    IF o.settlement_status <> 'due' THEN RAISE EXCEPTION 'الطلب رقم % لا يوجد عليه ما يُقفَّل الآن', o.order_no; END IF;
  END LOOP;
  pv := public.dafter_closing_preview(p_agent_id, p_order_ids);
  IF (pv->>'entries_count')::int = 0 AND (pv->>'total_due')::numeric = 0 THEN RAISE EXCEPTION 'لا يوجد ما يُقفَّل'; END IF;
  v_due := (pv->>'total_due')::numeric;
  IF v_settled > abs(v_due) THEN RAISE EXCEPTION 'المبلغ المسدد (%) أكبر من إجمالي المستحق (%)', v_settled, abs(v_due); END IF;
  INSERT INTO public.agent_closings (user_id, agent_id, carried_balance, orders_value, orders_shipping, returns_value, returns_shipping,
    adjustments_total, payments_total, total_due, settled_amount, remaining_balance, notes, idempotency_key, occurred_at,
    returns_full_value, returns_partial_value, discounts_total, penalties_total, manual_adjustments_total, payments_in_total, payments_out_total)
  VALUES (v_user, p_agent_id, (pv->>'carried_balance')::numeric, (pv->>'orders_value')::numeric, (pv->>'orders_shipping')::numeric,
    (pv->>'returns_value')::numeric, (pv->>'returns_shipping')::numeric, (pv->>'adjustments_total')::numeric, (pv->>'payments_total')::numeric,
    v_due, v_settled, v_due - sign(v_due) * v_settled, p_notes, p_idempotency_key, v_now,
    (pv->>'returns_full_value')::numeric, (pv->>'returns_partial_value')::numeric, (pv->>'discounts_total')::numeric,
    (pv->>'penalties_total')::numeric, (pv->>'manual_adjustments_total')::numeric, (pv->>'payments_in_total')::numeric, (pv->>'payments_out_total')::numeric)
  RETURNING id INTO v_id;
  -- only open entries; entries already closed are skipped by the NOT EXISTS, UNIQUE(ledger_entry_id) stays the hard guard
  INSERT INTO public.agent_closing_entries (closing_id, user_id, ledger_entry_id)
  SELECT v_id, v_user, l.id FROM public.agent_ledger l LEFT JOIN public.orders x ON x.id = l.order_id
   WHERE l.agent_id = p_agent_id
     AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
     AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND x.settlement_status = 'due'));
  -- per-closing order summary (an order may appear in several closings)
  INSERT INTO public.agent_closing_items (closing_id, user_id, order_id, order_net)
  SELECT v_id, v_user, l.order_id, sum(l.amount)
    FROM public.agent_ledger l JOIN public.agent_closing_entries e ON e.ledger_entry_id = l.id
   WHERE e.closing_id = v_id AND l.order_id IS NOT NULL
   GROUP BY l.order_id;
  FOREACH v_oid IN ARRAY COALESCE(p_order_ids,'{}') LOOP
    PERFORM public.dafter_recompute_settlement(v_oid);
  END LOOP;
  IF v_settled > 0 THEN
    v_dir := CASE WHEN v_due > 0 THEN 'from_agent'::public.agent_payment_direction ELSE 'to_agent'::public.agent_payment_direction END;
    INSERT INTO public.agent_payments (user_id, agent_id, direction, amount, closing_id, notes, idempotency_key, occurred_at)
    VALUES (v_user, p_agent_id, v_dir, v_settled, v_id, 'تسوية تقفيل', p_idempotency_key || ':pay', v_now) RETURNING id INTO v_pay;
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, payment_id, closing_id, description, occurred_at)
    VALUES (v_user, p_agent_id, CASE WHEN v_dir='from_agent' THEN 'payment_in'::public.agent_ledger_type ELSE 'payment_out'::public.agent_ledger_type END,
            CASE WHEN v_dir='from_agent' THEN -v_settled ELSE v_settled END, v_pay, v_id, 'تسوية تقفيل', v_now) RETURNING id INTO v_led;
    INSERT INTO public.agent_closing_entries (closing_id, user_id, ledger_entry_id) VALUES (v_id, v_user, v_led);
    INSERT INTO public.cash_effects (user_id, amount_delta, context, occurred_at, agent_id, source_type, source_id)
    VALUES (v_user, CASE WHEN v_dir='from_agent' THEN v_settled ELSE -v_settled END, 'business', v_now, p_agent_id, 'agent_payment', v_pay);
  END IF;
  RETURN v_id;
END $function$;

-- 6) Reverse closing: affected orders come from this closing's entries
CREATE OR REPLACE FUNCTION public.dafter_reverse_closing(p_closing_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_user uuid := auth.uid(); c public.agent_closings%ROWTYPE; l public.agent_ledger%ROWTYPE; v_pay uuid; v_now timestamptz := now();
  v_oid uuid; v_orders uuid[];
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'سبب العكس مطلوب'; END IF;
  SELECT * INTO c FROM public.agent_closings WHERE id = p_closing_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التقفيل غير موجود'; END IF;
  IF c.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'هذا التقفيل معكوس بالفعل'; END IF;
  PERFORM 1 FROM public.agents WHERE id = c.agent_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.agent_closings WHERE agent_id = c.agent_id AND reversed_at IS NULL AND closing_no > c.closing_no) THEN
    RAISE EXCEPTION 'يمكن عكس آخر تقفيل فقط — اعكس التقفيلات الأحدث أولًا'; END IF;
  SELECT COALESCE(array_agg(DISTINCT le.order_id), '{}') INTO v_orders
    FROM public.agent_closing_entries e JOIN public.agent_ledger le ON le.id = e.ledger_entry_id
   WHERE e.closing_id = c.id AND le.order_id IS NOT NULL;
  FOR l IN SELECT * FROM public.agent_ledger WHERE closing_id = c.id AND entry_type IN ('payment_in','payment_out') AND reversal_of IS NULL LOOP
    INSERT INTO public.agent_payments (user_id, agent_id, direction, amount, notes, idempotency_key, occurred_at)
    VALUES (v_user, l.agent_id, CASE WHEN l.entry_type='payment_in' THEN 'to_agent'::agent_payment_direction ELSE 'from_agent'::agent_payment_direction END,
            abs(l.amount), 'عكس تسوية تقفيل #'||c.closing_no, 'reverse:'||l.id, v_now) RETURNING id INTO v_pay;
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, payment_id, description, occurred_at, reversal_of)
    VALUES (v_user, l.agent_id, CASE WHEN l.entry_type='payment_in' THEN 'payment_out'::agent_ledger_type ELSE 'payment_in'::agent_ledger_type END,
            -l.amount, v_pay, 'عكس تسوية تقفيل #'||c.closing_no||': '||p_reason, v_now, l.id);
    INSERT INTO public.cash_effects (user_id, amount_delta, context, occurred_at, agent_id, source_type, source_id)
    VALUES (v_user, CASE WHEN l.entry_type='payment_in' THEN -abs(l.amount) ELSE abs(l.amount) END, 'business', v_now, l.agent_id, 'agent_payment', v_pay);
  END LOOP;
  DELETE FROM public.agent_closing_entries WHERE closing_id = c.id;
  UPDATE public.agent_closings SET reversed_at = v_now, reversed_by = v_user, reversal_reason = p_reason WHERE id = c.id;
  FOREACH v_oid IN ARRAY v_orders LOOP
    PERFORM public.dafter_recompute_settlement(v_oid);
  END LOOP;
END $function$;

-- 7) Atomic partial/full custody return: delivery part + return in ONE transaction
CREATE OR REPLACE FUNCTION public.dafter_record_custody_return(
  p_order_id uuid, p_delivery_items jsonb, p_delivery_key text,
  p_return_items jsonb, p_return_key text, p_receipt_status text,
  p_return_shipping numeric DEFAULT 0, p_agent_shipping_share numeric DEFAULT 0,
  p_notes text DEFAULT NULL, p_return_value numeric DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_ret uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM 1 FROM public.orders WHERE id = p_order_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF p_delivery_items IS NOT NULL AND jsonb_typeof(p_delivery_items) = 'array' AND jsonb_array_length(p_delivery_items) > 0 THEN
    PERFORM public.dafter_record_delivery(p_order_id, p_delivery_items, p_delivery_key, p_notes);
  END IF;
  v_ret := public.dafter_create_return(p_order_id, 'custody'::return_source, p_return_items, p_return_key, p_receipt_status,
                                       p_return_shipping, p_agent_shipping_share, p_notes, p_return_value);
  RETURN v_ret;
END $$;
REVOKE EXECUTE ON FUNCTION public.dafter_record_custody_return(uuid, jsonb, text, jsonb, text, text, numeric, numeric, text, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dafter_record_custody_return(uuid, jsonb, text, jsonb, text, text, numeric, numeric, text, numeric) TO authenticated;

-- 8) One-time recompute of existing orders (no ledger/closing rows touched)
DO $$ DECLARE v uuid; BEGIN
  FOR v IN SELECT DISTINCT order_id FROM public.order_item_progress LOOP
    PERFORM public.dafter_refresh_order(v);
  END LOOP;
END $$;