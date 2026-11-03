ALTER TABLE public.agent_closings
  ADD COLUMN IF NOT EXISTS returns_full_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS returns_partial_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discounts_total numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS penalties_total numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS manual_adjustments_total numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payments_in_total numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payments_out_total numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversed_by uuid,
  ADD COLUMN IF NOT EXISTS reversal_reason text;

ALTER TABLE public.agent_ledger ADD COLUMN IF NOT EXISTS reversal_of uuid REFERENCES public.agent_ledger(id);
CREATE UNIQUE INDEX IF NOT EXISTS agent_ledger_reversal_of_uniq ON public.agent_ledger(reversal_of) WHERE reversal_of IS NOT NULL;

-- backfill breakdown from linked entries
UPDATE public.agent_closings c SET
  returns_full_value = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id LEFT JOIN orders o ON o.id=l.order_id WHERE e.closing_id=c.id AND l.entry_type='return_value' AND o.status='returned_full'),0),
  returns_partial_value = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id LEFT JOIN orders o ON o.id=l.order_id WHERE e.closing_id=c.id AND l.entry_type='return_value' AND o.status IS DISTINCT FROM 'returned_full'),0),
  discounts_total = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id WHERE e.closing_id=c.id AND l.entry_type='discount'),0),
  penalties_total = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id WHERE e.closing_id=c.id AND l.entry_type='penalty'),0),
  manual_adjustments_total = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id WHERE e.closing_id=c.id AND l.entry_type='adjustment'),0),
  payments_in_total = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id WHERE e.closing_id=c.id AND l.entry_type='payment_in' AND l.closing_id IS DISTINCT FROM c.id),0),
  payments_out_total = COALESCE((SELECT sum(l.amount) FROM agent_closing_entries e JOIN agent_ledger l ON l.id=e.ledger_entry_id WHERE e.closing_id=c.id AND l.entry_type='payment_out' AND l.closing_id IS DISTINCT FROM c.id),0);

CREATE OR REPLACE FUNCTION public.dafter_create_closing(p_agent_id uuid, p_order_ids uuid[], p_settled_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL::text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
  IF (pv->>'entries_count')::int = 0 AND COALESCE(array_length(p_order_ids,1),0) = 0 AND (pv->>'total_due')::numeric = 0 THEN
    RAISE EXCEPTION 'لا يوجد ما يُقفَّل'; END IF;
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
     AND (l.order_id IS NULL OR l.order_id = ANY(COALESCE(p_order_ids,'{}')) OR x.settlement_status = 'closed');

  FOREACH v_oid IN ARRAY COALESCE(p_order_ids,'{}') LOOP
    INSERT INTO public.agent_closing_items (closing_id, user_id, order_id, order_net)
    VALUES (v_id, v_user, v_oid, COALESCE((SELECT sum(amount) FROM public.agent_ledger WHERE order_id = v_oid),0));
    UPDATE public.orders SET settlement_status = 'closed', closed_at = v_now WHERE id = v_oid;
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

-- Reverse a single mistaken entry (discount/penalty/adjustment/payment) with an opposite, documented entry
CREATE OR REPLACE FUNCTION public.dafter_reverse_ledger_entry(p_entry_id uuid, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); l public.agent_ledger%ROWTYPE; v_id uuid; v_pay uuid; p public.agent_payments%ROWTYPE; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'سبب العكس مطلوب'; END IF;
  SELECT * INTO l FROM public.agent_ledger WHERE id = p_entry_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'القيد غير موجود'; END IF;
  IF l.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'لا يمكن عكس قيد عكسي'; END IF;
  IF EXISTS (SELECT 1 FROM public.agent_ledger WHERE reversal_of = l.id) THEN RAISE EXCEPTION 'هذا القيد تم عكسه من قبل'; END IF;
  IF l.entry_type NOT IN ('discount','penalty','adjustment','payment_in','payment_out') THEN
    RAISE EXCEPTION 'هذا النوع من القيود يُصحح من مصدره (الاستلام/المرتجع) وليس بالعكس المباشر'; END IF;
  IF l.closing_id IS NOT NULL THEN RAISE EXCEPTION 'قيد تسوية تقفيل: استخدم عكس التقفيل'; END IF;

  IF l.entry_type IN ('payment_in','payment_out') THEN
    SELECT * INTO p FROM public.agent_payments WHERE id = l.payment_id;
    INSERT INTO public.agent_payments (user_id, agent_id, direction, amount, order_id, notes, idempotency_key, occurred_at)
    VALUES (v_user, l.agent_id, CASE WHEN l.entry_type='payment_in' THEN 'to_agent'::agent_payment_direction ELSE 'from_agent'::agent_payment_direction END,
            abs(l.amount), l.order_id, 'عكس قيد: '||p_reason, 'reverse:'||l.id, v_now) RETURNING id INTO v_pay;
    INSERT INTO public.cash_effects (user_id, amount_delta, context, occurred_at, agent_id, source_type, source_id)
    VALUES (v_user, CASE WHEN l.entry_type='payment_in' THEN -abs(l.amount) ELSE abs(l.amount) END, 'business', v_now, l.agent_id, 'agent_payment', v_pay);
  END IF;

  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, payment_id, description, occurred_at, reversal_of)
  VALUES (v_user, l.agent_id,
    CASE l.entry_type WHEN 'payment_in' THEN 'payment_out'::agent_ledger_type WHEN 'payment_out' THEN 'payment_in'::agent_ledger_type ELSE l.entry_type END,
    -l.amount, l.order_id, v_pay, 'عكس قيد: '||p_reason, v_now, l.id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

-- Reverse the latest closing of an agent: reopen its orders & entries, cancel its settlement payment
CREATE OR REPLACE FUNCTION public.dafter_reverse_closing(p_closing_id uuid, p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); c public.agent_closings%ROWTYPE; l public.agent_ledger%ROWTYPE; v_pay uuid; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'سبب العكس مطلوب'; END IF;
  SELECT * INTO c FROM public.agent_closings WHERE id = p_closing_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'التقفيل غير موجود'; END IF;
  IF c.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'هذا التقفيل معكوس بالفعل'; END IF;
  PERFORM 1 FROM public.agents WHERE id = c.agent_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.agent_closings WHERE agent_id = c.agent_id AND reversed_at IS NULL AND closing_no > c.closing_no) THEN
    RAISE EXCEPTION 'يمكن عكس آخر تقفيل فقط — اعكس التقفيلات الأحدث أولًا'; END IF;

  -- cancel settlement payment with opposite entries (kept as open entries so they net to zero)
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
  UPDATE public.orders SET settlement_status = 'due', closed_at = NULL
   WHERE id IN (SELECT order_id FROM public.agent_closing_items WHERE closing_id = c.id);
  UPDATE public.agent_closings SET reversed_at = v_now, reversed_by = v_user, reversal_reason = p_reason WHERE id = c.id;
END $function$;

GRANT EXECUTE ON FUNCTION public.dafter_reverse_ledger_entry(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dafter_reverse_closing(uuid, text) TO authenticated;