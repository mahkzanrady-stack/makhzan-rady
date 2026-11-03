CREATE OR REPLACE FUNCTION public.dafter_create_receipt(
  p_agent_id uuid, p_order_ids uuid[], p_paid_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_id uuid; v_oid uuid; o public.orders%ROWTYPE; v_rate public.shipping_rates%ROWTYPE;
  v_value numeric := 0; v_pieces numeric := 0; v_ship numeric := 0; v_net numeric; v_paid numeric := COALESCE(p_paid_amount,0);
  v_oval numeric; v_opcs numeric; v_pay uuid; v_led uuid; it record; v_now timestamptz := clock_timestamp(); v_zone text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user AND is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  SELECT id INTO v_id FROM public.agent_receipts WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF p_order_ids IS NULL OR array_length(p_order_ids,1) IS NULL THEN RAISE EXCEPTION 'اختار طلبًا واحدًا على الأقل'; END IF;
  IF v_paid < 0 THEN RAISE EXCEPTION 'المدفوع لا يكون سالبًا'; END IF;
  FOREACH v_oid IN ARRAY p_order_ids LOOP
    SELECT * INTO o FROM public.orders WHERE id = v_oid AND user_id = v_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'طلب غير موجود'; END IF;
    IF o.status NOT IN ('new','postponed','assigned') THEN RAISE EXCEPTION 'الطلب رقم % غير متاح للاستلام (حالته الحالية لا تسمح)', o.order_no; END IF;
    IF o.agent_id IS NOT NULL AND o.agent_id <> p_agent_id THEN RAISE EXCEPTION 'الطلب رقم % مسند لمندوب آخر', o.order_no; END IF;
    SELECT * INTO v_rate FROM public.shipping_rates
     WHERE agent_id = p_agent_id AND zone_id = o.zone_id AND user_id = v_user
       AND valid_from <= v_now AND (valid_to IS NULL OR valid_to > v_now)
     ORDER BY valid_from DESC LIMIT 1;
    IF NOT FOUND THEN
      SELECT name INTO v_zone FROM public.delivery_zones WHERE id = o.zone_id;
      RAISE EXCEPTION 'لا توجد تعريفة شحن سارية لهذا المندوب في منطقة «%» (طلب رقم %)', v_zone, o.order_no;
    END IF;
    SELECT COALESCE(sum(total_price),0), COALESCE(sum(quantity),0) INTO v_oval, v_opcs FROM public.order_items WHERE order_id = o.id;
    v_value := v_value + v_oval; v_pieces := v_pieces + v_opcs; v_ship := v_ship + v_rate.amount;
  END LOOP;
  v_net := v_value - v_ship;
  IF v_paid > GREATEST(v_net,0) THEN RAISE EXCEPTION 'المدفوع (%) أكبر من صافي المستحق (%)', v_paid, v_net; END IF;
  INSERT INTO public.agent_receipts (user_id, agent_id, total_value, total_pieces, total_shipping, net_due, paid_amount, remaining_amount, notes, idempotency_key, occurred_at)
  VALUES (v_user, p_agent_id, v_value, v_pieces, v_ship, v_net, v_paid, v_net - v_paid, p_notes, p_idempotency_key, v_now)
  RETURNING id INTO v_id;
  FOREACH v_oid IN ARRAY p_order_ids LOOP
    SELECT * INTO o FROM public.orders WHERE id = v_oid;
    SELECT * INTO v_rate FROM public.shipping_rates
     WHERE agent_id = p_agent_id AND zone_id = o.zone_id AND user_id = v_user
       AND valid_from <= v_now AND (valid_to IS NULL OR valid_to > v_now)
     ORDER BY valid_from DESC LIMIT 1;
    SELECT COALESCE(sum(total_price),0), COALESCE(sum(quantity),0) INTO v_oval, v_opcs FROM public.order_items WHERE order_id = o.id;
    INSERT INTO public.agent_receipt_orders (receipt_id, user_id, order_id, zone_id, shipping_rate_id, shipping_amount, order_value, pieces)
    VALUES (v_id, v_user, o.id, o.zone_id, v_rate.id, v_rate.amount, v_oval, v_opcs);
    FOR it IN SELECT * FROM public.order_items WHERE order_id = o.id LOOP
      INSERT INTO public.agent_receipt_items (receipt_id, user_id, order_id, order_item_id, product_id, quantity, value)
      VALUES (v_id, v_user, o.id, it.id, it.product_id, it.quantity, it.total_price);
      INSERT INTO public.inventory_effects (user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
      VALUES (v_user, it.product_id, -it.quantity, 'out', it.unit_cost, it.quantity*it.unit_cost, v_now, 'warehouse', p_agent_id, o.id, 'receipt', v_id),
             (v_user, it.product_id,  it.quantity, 'in',  it.unit_cost, it.quantity*it.unit_cost, v_now, 'agent_custody', p_agent_id, o.id, 'receipt', v_id);
    END LOOP;
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, receipt_id, description, occurred_at)
    VALUES (v_user, p_agent_id, 'receipt_value', v_oval, o.id, v_id, 'قيمة طلب رقم ' || o.order_no, v_now);
    IF v_rate.amount <> 0 THEN
      INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, receipt_id, shipping_rate_id, description, occurred_at)
      VALUES (v_user, p_agent_id, 'receipt_shipping', -v_rate.amount, o.id, v_id, v_rate.id, 'شحن طلب رقم ' || o.order_no, v_now);
    END IF;
    UPDATE public.orders SET agent_id = p_agent_id, status = 'received', is_postponed = false, postponed_until = NULL WHERE id = o.id;
  END LOOP;
  IF v_paid > 0 THEN
    INSERT INTO public.agent_payments (user_id, agent_id, direction, amount, receipt_id, notes, idempotency_key, occurred_at)
    VALUES (v_user, p_agent_id, 'from_agent', v_paid, v_id, 'دفعة وقت الاستلام', p_idempotency_key || ':pay', v_now) RETURNING id INTO v_pay;
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, receipt_id, payment_id, description, occurred_at)
    VALUES (v_user, p_agent_id, 'payment_in', -v_paid, v_id, v_pay, 'دفعة وقت الاستلام', v_now);
    INSERT INTO public.cash_effects (user_id, amount_delta, context, occurred_at, agent_id, source_type, source_id)
    VALUES (v_user, v_paid, 'business', v_now, p_agent_id, 'agent_payment', v_pay);
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.dafter_create_receipt(uuid,uuid[],numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dafter_create_receipt(uuid,uuid[],numeric,text,text) TO authenticated;