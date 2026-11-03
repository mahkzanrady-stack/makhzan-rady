CREATE OR REPLACE FUNCTION public.create_money_in(p_amount numeric, p_category text, p_notes text, p_beneficiary_id uuid DEFAULT NULL, p_context tx_context DEFAULT 'business')
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'غير مسجل الدخول'; END IF;
  IF p_category IS NULL OR btrim(p_category) = '' THEN RAISE EXCEPTION 'أموال داخلة: اختر البند'; END IF;
  IF p_notes IS NULL OR btrim(p_notes) = '' THEN RAISE EXCEPTION 'أموال داخلة: البيان إلزامي'; END IF;
  v_id := public.create_operation(p_type := 'money_in', p_paid_amount := p_amount,
    p_beneficiary_id := p_beneficiary_id, p_context := p_context,
    p_reference := btrim(p_category), p_notes := btrim(p_notes));
  UPDATE public.operations SET category = btrim(p_category) WHERE id = v_id;
  -- أثر على المستفيد مثل التحصيل: المبلغ الداخل منه يُخصم من رصيده
  IF p_beneficiary_id IS NOT NULL THEN
    INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
    VALUES (v_id, v_user, p_beneficiary_id, 'customer_receivable', -p_amount, now());
  END IF;
  RETURN v_id;
END;
$function$;