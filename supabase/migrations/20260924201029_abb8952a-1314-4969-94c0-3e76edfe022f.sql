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
  IF l.entry_type::text NOT IN ('discount','penalty','adjustment','settlement','payment_in','payment_out') THEN
    RAISE EXCEPTION 'هذا النوع من القيود يُصحح من مصدره (الاستلام/المرتجع) وليس بالعكس المباشر'; END IF;
  IF l.closing_id IS NOT NULL THEN RAISE EXCEPTION 'قيد تسوية تقفيل: استخدم عكس التقفيل'; END IF;
  IF EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id) THEN
    RAISE EXCEPTION 'الحركة غير مؤهلة للعكس: داخلة في تقفيل معتمد — اعكس التقفيل أولًا أو سجّل تعديلًا'; END IF;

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