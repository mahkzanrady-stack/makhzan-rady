ALTER TABLE public.order_returns
  ADD COLUMN IF NOT EXISTS receipt_status text NOT NULL DEFAULT 'received',
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS received_by uuid,
  ADD COLUMN IF NOT EXISTS receive_idempotency_key text;
UPDATE public.order_returns SET received_at = COALESCE(received_at, occurred_at) WHERE receipt_status = 'received';
ALTER TABLE public.order_returns ADD CONSTRAINT order_returns_receipt_status_chk CHECK (receipt_status IN ('pending_receipt','received'));
ALTER TABLE public.order_returns ADD CONSTRAINT order_returns_received_fields_chk CHECK (receipt_status = 'received' OR (received_at IS NULL AND received_by IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS order_returns_receive_key ON public.order_returns(user_id, receive_idempotency_key) WHERE receive_idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agent_ledger_return_value_once ON public.agent_ledger(return_id) WHERE entry_type = 'return_value' AND reversal_of IS NULL AND return_id IS NOT NULL;

-- Settlement status recompute (per-entry aware)
CREATE OR REPLACE FUNCTION public.dafter_recompute_settlement(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r numeric; d numeric; rc numeric; v_settle public.order_settlement_status; v_pending boolean; v_unclosed boolean; v_any_closed boolean;
BEGIN
  SELECT COALESCE(sum(received_qty),0), COALESCE(sum(delivered_qty),0), COALESCE(sum(returned_custody_qty),0)
    INTO r, d, rc FROM public.order_item_progress WHERE order_id = p_order_id;
  IF r = 0 OR r - d - rc > 0 THEN v_settle := 'not_due';
  ELSE
    v_pending := EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = p_order_id AND receipt_status = 'pending_receipt');
    v_unclosed := EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = p_order_id
                            AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id));
    v_any_closed := EXISTS (SELECT 1 FROM public.agent_ledger l JOIN public.agent_closing_entries e ON e.ledger_entry_id = l.id WHERE l.order_id = p_order_id);
    IF NOT v_pending AND NOT v_unclosed AND v_any_closed THEN v_settle := 'closed'; ELSE v_settle := 'due'; END IF;
  END IF;
  UPDATE public.orders SET settlement_status = v_settle,
         closed_at = CASE WHEN v_settle = 'closed' THEN COALESCE(closed_at, now()) ELSE NULL END
   WHERE id = p_order_id AND settlement_status IS DISTINCT FROM v_settle;
END $$;
REVOKE EXECUTE ON FUNCTION public.dafter_recompute_settlement(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.dafter_refresh_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE q numeric; r numeric; d numeric; rc numeric; rd numeric; rem numeric; v_status public.order_status;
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
  PERFORM public.dafter_recompute_settlement(p_order_id);
END $function$;

-- Post stock + account effects of a return (called once, on receipt)
CREATE OR REPLACE FUNCTION public.dafter_post_return_effects(p_return_id uuid, p_now timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rt public.order_returns%ROWTYPE; o public.orders%ROWTYPE; it record; v_op uuid; v_oi uuid; v_cost numeric := 0;
  v_d numeric; v_rc numeric; v_r numeric; v_ship record; v_pending_others boolean;
BEGIN
  SELECT * INTO rt FROM public.order_returns WHERE id = p_return_id;
  SELECT * INTO o FROM public.orders WHERE id = rt.order_id;
  SELECT COALESCE(sum(ri.quantity * p.unit_cost),0) INTO v_cost FROM public.order_return_items ri JOIN public.order_item_progress p ON p.order_item_id = ri.order_item_id WHERE ri.return_id = rt.id;
  IF rt.source = 'delivered' THEN
    INSERT INTO public.operations (user_id, type, status, context, beneficiary_id, total_amount, paid_amount, cost_amount, reference, notes, occurred_at, source)
    VALUES (rt.user_id, 'sale_return', 'active', 'business', o.beneficiary_id, rt.return_value, rt.return_value, v_cost, 'order:' || o.order_no, COALESCE(rt.notes,'مرتجع طلب رقم ' || o.order_no), p_now, 'dafter')
    RETURNING id INTO v_op;
    UPDATE public.order_returns SET operation_id = v_op WHERE id = rt.id;
  END IF;
  FOR it IN SELECT ri.*, p.unit_cost FROM public.order_return_items ri JOIN public.order_item_progress p ON p.order_item_id = ri.order_item_id WHERE ri.return_id = rt.id LOOP
    IF rt.source = 'custody' THEN
      INSERT INTO public.inventory_effects (user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
      VALUES (rt.user_id, it.product_id, -it.quantity, 'out', it.unit_cost, it.quantity*it.unit_cost, p_now, 'agent_custody', rt.agent_id, o.id, 'return', rt.id),
             (rt.user_id, it.product_id,  it.quantity, 'in',  it.unit_cost, it.quantity*it.unit_cost, p_now, 'warehouse', rt.agent_id, o.id, 'return', rt.id);
    ELSE
      INSERT INTO public.operation_items (operation_id, user_id, product_id, quantity, unit_price, unit_cost, total_price, total_cost)
      VALUES (v_op, rt.user_id, it.product_id, it.quantity, it.unit_price, it.unit_cost, it.quantity*it.unit_price, it.quantity*it.unit_cost) RETURNING id INTO v_oi;
      INSERT INTO public.inventory_effects (operation_id, operation_item_id, user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
      VALUES (v_op, v_oi, rt.user_id, it.product_id, it.quantity, 'in', it.unit_cost, it.quantity*it.unit_cost, p_now, 'warehouse', rt.agent_id, o.id, 'return', rt.id);
    END IF;
  END LOOP;
  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
  VALUES (rt.user_id, rt.agent_id, 'return_value', -rt.return_value, o.id, rt.id, 'قيمة مرتجع طلب رقم ' || o.order_no, p_now);
  IF rt.return_shipping > 0 THEN
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
    VALUES (rt.user_id, rt.agent_id, 'return_shipping', -rt.return_shipping, o.id, rt.id, 'شحن مرتجع مستحق للمندوب — طلب رقم ' || o.order_no, p_now);
  END IF;
  IF rt.agent_shipping_share > 0 THEN
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
    VALUES (rt.user_id, rt.agent_id, 'return_shipping', rt.agent_shipping_share, o.id, rt.id, 'جزء شحن المرتجع يتحمله المندوب — طلب رقم ' || o.order_no, p_now);
  END IF;
  IF v_op IS NOT NULL THEN
    INSERT INTO public.operation_audit_log (operation_id, user_id, action, after_data)
    VALUES (v_op, rt.user_id, 'created', (SELECT to_jsonb(x) FROM public.operations x WHERE x.id = v_op));
  END IF;
  -- full custody return (nothing delivered): reverse outbound shipping once
  SELECT COALESCE(sum(received_qty),0), COALESCE(sum(delivered_qty),0), COALESCE(sum(returned_custody_qty),0)
    INTO v_r, v_d, v_rc FROM public.order_item_progress WHERE order_id = o.id;
  v_pending_others := EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = o.id AND receipt_status = 'pending_receipt' AND id <> rt.id);
  IF rt.source = 'custody' AND v_d = 0 AND v_rc = v_r AND NOT v_pending_others
     AND NOT EXISTS (SELECT 1 FROM public.agent_ledger WHERE order_id = o.id AND entry_type = 'receipt_shipping' AND return_id IS NOT NULL) THEN
    SELECT shipping_amount, shipping_rate_id, receipt_id INTO v_ship FROM public.agent_receipt_orders WHERE order_id = o.id;
    IF FOUND AND v_ship.shipping_amount <> 0 THEN
      INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, receipt_id, return_id, shipping_rate_id, description, occurred_at)
      VALUES (rt.user_id, rt.agent_id, 'receipt_shipping', v_ship.shipping_amount, o.id, v_ship.receipt_id, rt.id, v_ship.shipping_rate_id,
              'عكس شحن طلب لم يُسلَّم — طلب رقم ' || o.order_no, p_now);
    END IF;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.dafter_post_return_effects(uuid, timestamptz) FROM public, anon, authenticated;

DROP FUNCTION IF EXISTS public.dafter_create_return(uuid, return_source, jsonb, text, numeric, numeric, text, numeric);
CREATE OR REPLACE FUNCTION public.dafter_create_return(p_order_id uuid, p_source return_source, p_items jsonb, p_idempotency_key text,
  p_receipt_status text, p_return_shipping numeric DEFAULT 0, p_agent_shipping_share numeric DEFAULT 0, p_notes text DEFAULT NULL, p_return_value numeric DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_user uuid := auth.uid(); o public.orders%ROWTYPE; v_id uuid; v_item jsonb; pr record;
  v_qty numeric; v_avail numeric; v_value numeric := 0; v_now timestamptz := now();
  v_lines jsonb := '[]'::jsonb; v_rs numeric := COALESCE(p_return_shipping,0); v_share numeric := COALESCE(p_agent_shipping_share,0);
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  IF p_receipt_status IS NULL OR p_receipt_status NOT IN ('pending_receipt','received') THEN RAISE EXCEPTION 'حدد حالة استلام المرتجع'; END IF;
  SELECT * INTO o FROM public.orders WHERE id = p_order_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  SELECT id INTO v_id FROM public.order_returns WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF o.agent_id IS NULL OR o.status IN ('new','postponed','assigned','cancelled') THEN RAISE EXCEPTION 'الطلب لم يُستلم من مندوب بعد'; END IF;
  IF v_rs < 0 OR v_share < 0 OR v_share > v_rs THEN RAISE EXCEPTION 'قيم شحن المرتجع غير صحيحة (حصة المندوب لا تتجاوز شحن المرتجع)'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'اختار المنتجات المرتجعة'; END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_item->>'quantity')::numeric,0);
    IF v_qty = 0 THEN CONTINUE; END IF;
    IF v_qty < 0 THEN RAISE EXCEPTION 'الكمية لا تكون سالبة'; END IF;
    SELECT * INTO pr FROM public.order_item_progress WHERE order_item_id = (v_item->>'order_item_id')::uuid AND order_id = o.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'سطر لا يتبع الطلب'; END IF;
    v_avail := CASE WHEN p_source = 'custody' THEN pr.received_qty - pr.delivered_qty - pr.returned_custody_qty
                    ELSE pr.delivered_qty - pr.returned_delivered_qty END;
    IF v_qty > v_avail THEN RAISE EXCEPTION 'الكمية المرتجعة (%) أكبر من القابل للإرجاع (%)', v_qty, v_avail; END IF;
    v_value := v_value + v_qty * pr.unit_price;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('oi', pr.order_item_id, 'pid', pr.product_id, 'q', v_qty, 'p', pr.unit_price));
  END LOOP;
  IF jsonb_array_length(v_lines) = 0 THEN RAISE EXCEPTION 'لا توجد كميات مرتجعة'; END IF;
  IF p_return_value IS NOT NULL THEN
    IF p_return_value < 0 THEN RAISE EXCEPTION 'قيمة المرتجع لا تكون سالبة'; END IF;
    v_value := p_return_value;
  END IF;
  INSERT INTO public.order_returns (user_id, order_id, agent_id, beneficiary_id, source, return_value, return_shipping, agent_shipping_share, notes, idempotency_key, occurred_at,
    receipt_status, received_at, received_by)
  VALUES (v_user, o.id, o.agent_id, o.beneficiary_id, p_source, v_value, v_rs, v_share, p_notes, p_idempotency_key, v_now,
    p_receipt_status, CASE WHEN p_receipt_status='received' THEN v_now END, CASE WHEN p_receipt_status='received' THEN v_user END)
  RETURNING id INTO v_id;
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    INSERT INTO public.order_return_items (return_id, user_id, order_item_id, product_id, quantity, unit_price, value)
    VALUES (v_id, v_user, (v_item->>'oi')::uuid, (v_item->>'pid')::uuid, (v_item->>'q')::numeric, (v_item->>'p')::numeric, (v_item->>'q')::numeric*(v_item->>'p')::numeric);
  END LOOP;
  IF p_receipt_status = 'received' THEN PERFORM public.dafter_post_return_effects(v_id, v_now); END IF;
  PERFORM public.dafter_refresh_order(o.id);
  RETURN v_id;
END $function$;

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
  PERFORM public.dafter_recompute_settlement(rt.order_id);
  RETURN rt.id;
END $$;
REVOKE EXECUTE ON FUNCTION public.dafter_receive_return(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dafter_receive_return(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dafter_create_return(uuid, return_source, jsonb, text, text, numeric, numeric, text, numeric) TO authenticated;

-- Preview: due, not-yet-closed entries only
CREATE OR REPLACE FUNCTION public.dafter_closing_preview(p_agent_id uuid, p_order_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_user uuid := auth.uid(); r jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  WITH inc AS (
    SELECT l.*, l.entry_type::text AS et, o.status AS order_status FROM public.agent_ledger l
     LEFT JOIN public.orders o ON o.id = l.order_id
     WHERE l.agent_id = p_agent_id
       AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
       AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND o.settlement_status <> 'not_due') OR o.settlement_status = 'closed')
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
    'returns_full_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND order_status='returned_full'),0),
    'returns_partial_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND order_status IS DISTINCT FROM 'returned_full'),0),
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
    IF o.settlement_status <> 'due' THEN RAISE EXCEPTION 'الطلب رقم % غير مؤهل للتقفيل', o.order_no; END IF;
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

  INSERT INTO public.agent_closing_entries (closing_id, user_id, ledger_entry_id)
  SELECT v_id, v_user, l.id FROM public.agent_ledger l LEFT JOIN public.orders x ON x.id = l.order_id
   WHERE l.agent_id = p_agent_id
     AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
     AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND x.settlement_status <> 'not_due') OR x.settlement_status = 'closed');

  FOREACH v_oid IN ARRAY COALESCE(p_order_ids,'{}') LOOP
    INSERT INTO public.agent_closing_items (closing_id, user_id, order_id, order_net)
    VALUES (v_id, v_user, v_oid, COALESCE((SELECT sum(l.amount) FROM public.agent_ledger l JOIN public.agent_closing_entries e ON e.ledger_entry_id = l.id
                                           WHERE l.order_id = v_oid AND e.closing_id = v_id),0));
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

CREATE OR REPLACE FUNCTION public.dafter_reverse_closing(p_closing_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_user uuid := auth.uid(); c public.agent_closings%ROWTYPE; l public.agent_ledger%ROWTYPE; v_pay uuid; v_now timestamptz := now(); v_oid uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'سبب العكس مطلوب'; END IF;
  SELECT * INTO c FROM public.agent_closings WHERE id = p_closing_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التقفيل غير موجود'; END IF;
  IF c.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'هذا التقفيل معكوس بالفعل'; END IF;
  PERFORM 1 FROM public.agents WHERE id = c.agent_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.agent_closings WHERE agent_id = c.agent_id AND reversed_at IS NULL AND closing_no > c.closing_no) THEN
    RAISE EXCEPTION 'يمكن عكس آخر تقفيل فقط — اعكس التقفيلات الأحدث أولًا'; END IF;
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
  FOR v_oid IN SELECT order_id FROM public.agent_closing_items WHERE closing_id = c.id LOOP
    PERFORM public.dafter_recompute_settlement(v_oid);
  END LOOP;
END $function$;