CREATE OR REPLACE FUNCTION public.dafter_agent_payment(p_agent_id uuid, p_direction agent_payment_direction, p_amount numeric, p_idempotency_key text, p_order_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); v_id uuid; v_bal numeric; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  SELECT id INTO v_id FROM public.agent_payments WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'المبلغ لازم يكون أكبر من صفر'; END IF;
  IF p_order_id IS NOT NULL THEN
    PERFORM 1 FROM public.orders WHERE id = p_order_id AND agent_id = p_agent_id AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'الطلب لا يخص هذا المندوب'; END IF;
  END IF;
  SELECT COALESCE(sum(amount),0) INTO v_bal FROM public.agent_ledger WHERE agent_id = p_agent_id;
  -- الدفعة من المندوب مسموحة بأي مبلغ؛ الزيادة تصبح رصيدًا له في ذمة الشركة
  IF p_direction = 'to_agent' AND p_amount > GREATEST(-v_bal,0) THEN
    RAISE EXCEPTION 'المبلغ (%) أكبر من المستحق للمندوب (%)', p_amount, GREATEST(-v_bal,0); END IF;

  INSERT INTO public.agent_payments (user_id, agent_id, direction, amount, order_id, notes, idempotency_key, occurred_at)
  VALUES (v_user, p_agent_id, p_direction, p_amount, p_order_id, p_notes, p_idempotency_key, v_now) RETURNING id INTO v_id;
  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, payment_id, description, occurred_at)
  VALUES (v_user, p_agent_id, CASE WHEN p_direction='from_agent' THEN 'payment_in'::public.agent_ledger_type ELSE 'payment_out'::public.agent_ledger_type END,
          CASE WHEN p_direction='from_agent' THEN -p_amount ELSE p_amount END, p_order_id, v_id,
          COALESCE(p_notes, CASE WHEN p_direction='from_agent' THEN 'دفعة من المندوب' ELSE 'دفعة للمندوب' END), v_now);
  INSERT INTO public.cash_effects (user_id, amount_delta, context, occurred_at, agent_id, source_type, source_id)
  VALUES (v_user, CASE WHEN p_direction='from_agent' THEN p_amount ELSE -p_amount END, 'business', v_now, p_agent_id, 'agent_payment', v_id);
  RETURN v_id;
END $function$;