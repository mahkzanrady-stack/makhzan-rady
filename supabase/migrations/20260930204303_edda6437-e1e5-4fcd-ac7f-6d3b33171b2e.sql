CREATE OR REPLACE FUNCTION public.post_advance_party_effect()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  -- السلفة المدفوعة لمنتفع = حق لنا (ما لنا) وليست مصروفًا. الإلغاء يعكسها عبر cancel_operation.
  IF NEW.type = 'expense' AND NEW.status = 'active' AND NEW.beneficiary_id IS NOT NULL
     AND COALESCE(NEW.reference,'') LIKE '%سلف%' AND COALESCE(NEW.total_amount,0) > 0 THEN
    INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
    VALUES (NEW.id, NEW.user_id, NEW.beneficiary_id, 'advance_receivable', NEW.total_amount, NEW.occurred_at);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.post_advance_party_effect() FROM anon, public, authenticated;
CREATE TRIGGER trg_post_advance_party_effect AFTER INSERT ON public.operations
FOR EACH ROW EXECUTE FUNCTION public.post_advance_party_effect();

CREATE OR REPLACE FUNCTION public.create_money_in(p_amount numeric, p_category text, p_notes text, p_beneficiary_id uuid DEFAULT NULL, p_context tx_context DEFAULT 'business')
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_user uuid := auth.uid(); v_is_repay boolean;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'غير مسجل الدخول'; END IF;
  IF p_category IS NULL OR btrim(p_category) = '' THEN RAISE EXCEPTION 'أموال داخلة: اختر البند'; END IF;
  IF p_notes IS NULL OR btrim(p_notes) = '' THEN RAISE EXCEPTION 'أموال داخلة: البيان إلزامي'; END IF;
  v_is_repay := btrim(p_category) = 'سداد سلفة' OR EXISTS (
    SELECT 1 FROM public.movement_types m WHERE m.id::text = btrim(p_category) AND m.name = 'سداد سلفة');
  IF v_is_repay AND p_beneficiary_id IS NULL THEN RAISE EXCEPTION 'سداد سلفة: اختر المنتفع'; END IF;
  v_id := public.create_operation(p_type := 'money_in', p_paid_amount := p_amount,
    p_beneficiary_id := p_beneficiary_id, p_context := p_context,
    p_reference := btrim(p_category), p_notes := btrim(p_notes));
  UPDATE public.operations SET category = btrim(p_category) WHERE id = v_id;
  IF p_beneficiary_id IS NOT NULL THEN
    INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
    VALUES (v_id, v_user, p_beneficiary_id,
      CASE WHEN v_is_repay THEN 'advance_receivable'::public.party_effect_kind ELSE 'customer_receivable'::public.party_effect_kind END,
      -p_amount, now());
  END IF;
  RETURN v_id;
END;
$function$;