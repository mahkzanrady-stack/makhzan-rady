
-- ===== helper: recompute operational state of an order from movements =====
CREATE OR REPLACE FUNCTION public.dafter_refresh_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q numeric; r numeric; d numeric; rc numeric; rd numeric; rem numeric;
  v_status public.order_status; v_settle public.order_settlement_status; v_old public.orders%ROWTYPE;
BEGIN
  SELECT * INTO v_old FROM public.orders WHERE id = p_order_id;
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
  IF v_old.settlement_status = 'closed' THEN v_settle := 'closed';
  ELSIF rem = 0 THEN v_settle := 'due';
  ELSE v_settle := 'not_due';
  END IF;
  UPDATE public.orders SET status = v_status, settlement_status = v_settle,
         is_postponed = CASE WHEN rem = 0 THEN false ELSE is_postponed END
   WHERE id = p_order_id;
END $$;
REVOKE ALL ON FUNCTION public.dafter_refresh_order(uuid) FROM PUBLIC, anon, authenticated;

-- ===== orders =====
CREATE OR REPLACE FUNCTION public.dafter_create_order(
  p_beneficiary_id uuid, p_zone_id uuid, p_items jsonb, p_idempotency_key text,
  p_address text DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_id uuid; v_item jsonb; v_prod public.products%ROWTYPE;
  v_qty numeric; v_price numeric; v_total numeric := 0; v_var uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  SELECT id INTO v_id FROM public.orders WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  PERFORM 1 FROM public.beneficiaries WHERE id = p_beneficiary_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'المستفيد غير صحيح'; END IF;
  PERFORM 1 FROM public.delivery_zones WHERE id = p_zone_id AND user_id = v_user AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'منطقة التوصيل غير صحيحة'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'الطلب لازم يحتوي على منتج واحد على الأقل'; END IF;

  INSERT INTO public.orders (user_id, beneficiary_id, zone_id, address, notes, idempotency_key)
  VALUES (v_user, p_beneficiary_id, p_zone_id, p_address, p_notes, p_idempotency_key) RETURNING id INTO v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::uuid AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'منتج غير صحيح'; END IF;
    v_var := NULLIF(v_item->>'variant_id','')::uuid;
    IF v_var IS NOT NULL THEN
      PERFORM 1 FROM public.product_variants WHERE id = v_var AND product_id = v_prod.id AND user_id = v_user;
      IF NOT FOUND THEN RAISE EXCEPTION 'الصنف الفرعي لا يتبع المنتج'; END IF;
    END IF;
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    v_price := COALESCE((v_item->>'unit_price')::numeric, v_prod.sale_price);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'الكمية لازم تكون أكبر من صفر'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'السعر لا يكون سالبًا'; END IF;
    INSERT INTO public.order_items (order_id, user_id, product_id, variant_id, quantity, unit_price, unit_cost, total_price, notes)
    VALUES (v_id, v_user, v_prod.id, v_var, v_qty, v_price, COALESCE(v_prod.purchase_price,0), v_qty * v_price, v_item->>'notes');
    v_total := v_total + v_qty * v_price;
  END LOOP;
  UPDATE public.orders SET total_amount = v_total WHERE id = v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.dafter_order_action(
  p_order_id uuid, p_action text, p_agent_id uuid DEFAULT NULL, p_postponed_until date DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); o public.orders%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  SELECT * INTO o FROM public.orders WHERE id = p_order_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF p_action = 'postpone' THEN
    IF o.status IN ('new','assigned') THEN
      UPDATE public.orders SET status = 'postponed', is_postponed = true, postponed_until = p_postponed_until WHERE id = o.id;
    ELSIF o.status IN ('received','partially_delivered','returned_partial') AND o.settlement_status = 'not_due' THEN
      UPDATE public.orders SET is_postponed = true, postponed_until = p_postponed_until WHERE id = o.id;
    ELSE RAISE EXCEPTION 'لا يمكن تأجيل طلب بهذه الحالة'; END IF;
  ELSIF p_action = 'unpostpone' THEN
    IF o.status = 'postponed' THEN
      UPDATE public.orders SET status = CASE WHEN agent_id IS NULL THEN 'new'::public.order_status ELSE 'assigned'::public.order_status END,
             is_postponed = false, postponed_until = NULL WHERE id = o.id;
    ELSE UPDATE public.orders SET is_postponed = false, postponed_until = NULL WHERE id = o.id; END IF;
  ELSIF p_action = 'assign' THEN
    IF o.status NOT IN ('new','postponed','assigned') THEN RAISE EXCEPTION 'الطلب تم استلامه بالفعل ولا يُعاد إسناده'; END IF;
    PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
    UPDATE public.orders SET agent_id = p_agent_id, status = 'assigned', is_postponed = false WHERE id = o.id;
  ELSIF p_action = 'unassign' THEN
    IF o.status NOT IN ('assigned','postponed') THEN RAISE EXCEPTION 'لا يمكن إلغاء الإسناد بعد الاستلام'; END IF;
    UPDATE public.orders SET agent_id = NULL, status = 'new' WHERE id = o.id;
  ELSIF p_action = 'cancel' THEN
    IF o.status NOT IN ('new','postponed','assigned') THEN RAISE EXCEPTION 'الطلب خرج مع مندوب — استخدم المرتجع بدل الإلغاء'; END IF;
    UPDATE public.orders SET status = 'cancelled' WHERE id = o.id;
  ELSE RAISE EXCEPTION 'إجراء غير معروف'; END IF;
END $$;

-- ===== shipping rates (append-only) =====
CREATE OR REPLACE FUNCTION public.dafter_set_shipping_rate(p_agent_id uuid, p_zone_id uuid, p_amount numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_id uuid; v_now timestamptz := clock_timestamp();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN RAISE EXCEPTION 'قيمة الشحن غير صحيحة'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  PERFORM 1 FROM public.delivery_zones WHERE id = p_zone_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'المنطقة غير صحيحة'; END IF;
  UPDATE public.shipping_rates SET valid_to = v_now
   WHERE agent_id = p_agent_id AND zone_id = p_zone_id AND user_id = v_user AND valid_to IS NULL;
  INSERT INTO public.shipping_rates (user_id, agent_id, zone_id, amount, valid_from)
  VALUES (v_user, p_agent_id, p_zone_id, p_amount, v_now) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ===== receipt / assignment =====
CREATE OR REPLACE FUNCTION public.dafter_create_receipt(
  p_agent_id uuid, p_order_ids uuid[], p_paid_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_id uuid; v_oid uuid; o public.orders%ROWTYPE; v_rate public.shipping_rates%ROWTYPE;
  v_value numeric := 0; v_pieces numeric := 0; v_ship numeric := 0; v_net numeric; v_paid numeric := COALESCE(p_paid_amount,0);
  v_oval numeric; v_opcs numeric; v_pay uuid; v_led uuid; it record; v_now timestamptz := now(); v_zone text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user AND is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  SELECT id INTO v_id FROM public.agent_receipts WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF p_order_ids IS NULL OR array_length(p_order_ids,1) IS NULL THEN RAISE EXCEPTION 'اختار طلبًا واحدًا على الأقل'; END IF;
  IF v_paid < 0 THEN RAISE EXCEPTION 'المدفوع لا يكون سالبًا'; END IF;

  -- validation + totals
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

-- ===== delivery to customer (becomes a Dafter sale) =====
CREATE OR REPLACE FUNCTION public.dafter_record_delivery(
  p_order_id uuid, p_items jsonb, p_idempotency_key text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); o public.orders%ROWTYPE; v_id uuid; v_op uuid; v_item jsonb; pr record;
  v_qty numeric; v_avail numeric; v_value numeric := 0; v_cost numeric := 0; v_oi uuid; v_now timestamptz := now();
  v_lines jsonb := '[]'::jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  SELECT * INTO o FROM public.orders WHERE id = p_order_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  SELECT id INTO v_id FROM public.order_deliveries WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF o.agent_id IS NULL OR o.status NOT IN ('received','partially_delivered','returned_partial') THEN
    RAISE EXCEPTION 'الطلب ليس في عهدة مندوب'; END IF;

  -- null items = deliver everything remaining in custody
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('order_item_id', order_item_id, 'quantity', received_qty - delivered_qty - returned_custody_qty)), '[]'::jsonb)
      INTO p_items FROM public.order_item_progress WHERE order_id = o.id AND received_qty - delivered_qty - returned_custody_qty > 0;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_item->>'quantity')::numeric,0);
    IF v_qty = 0 THEN CONTINUE; END IF;
    IF v_qty < 0 THEN RAISE EXCEPTION 'الكمية لا تكون سالبة'; END IF;
    SELECT * INTO pr FROM public.order_item_progress WHERE order_item_id = (v_item->>'order_item_id')::uuid AND order_id = o.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'سطر لا يتبع الطلب'; END IF;
    v_avail := pr.received_qty - pr.delivered_qty - pr.returned_custody_qty;
    IF v_qty > v_avail THEN RAISE EXCEPTION 'الكمية المسلّمة (%) أكبر من المتاح في العهدة (%)', v_qty, v_avail; END IF;
    v_value := v_value + v_qty * pr.unit_price; v_cost := v_cost + v_qty * pr.unit_cost;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('oi', pr.order_item_id, 'pid', pr.product_id, 'q', v_qty, 'p', pr.unit_price, 'c', pr.unit_cost));
  END LOOP;
  IF jsonb_array_length(v_lines) = 0 THEN RAISE EXCEPTION 'لا توجد كميات للتسليم'; END IF;

  INSERT INTO public.operations (user_id, type, status, context, beneficiary_id, total_amount, paid_amount, cost_amount, reference, notes, occurred_at, source)
  VALUES (v_user, 'sale', 'active', 'business', o.beneficiary_id, v_value, v_value, v_cost, 'order:' || o.order_no, COALESCE(p_notes,'تسليم طلب رقم ' || o.order_no), v_now, 'dafter')
  RETURNING id INTO v_op;
  INSERT INTO public.order_deliveries (user_id, order_id, agent_id, operation_id, value, notes, idempotency_key, occurred_at)
  VALUES (v_user, o.id, o.agent_id, v_op, v_value, p_notes, p_idempotency_key, v_now) RETURNING id INTO v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    INSERT INTO public.operation_items (operation_id, user_id, product_id, quantity, unit_price, unit_cost, total_price, total_cost)
    VALUES (v_op, v_user, (v_item->>'pid')::uuid, (v_item->>'q')::numeric, (v_item->>'p')::numeric, (v_item->>'c')::numeric,
            (v_item->>'q')::numeric*(v_item->>'p')::numeric, (v_item->>'q')::numeric*(v_item->>'c')::numeric) RETURNING id INTO v_oi;
    INSERT INTO public.order_delivery_items (delivery_id, user_id, order_item_id, quantity, value)
    VALUES (v_id, v_user, (v_item->>'oi')::uuid, (v_item->>'q')::numeric, (v_item->>'q')::numeric*(v_item->>'p')::numeric);
    INSERT INTO public.inventory_effects (operation_id, operation_item_id, user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
    VALUES (v_op, v_oi, v_user, (v_item->>'pid')::uuid, -(v_item->>'q')::numeric, 'out', (v_item->>'c')::numeric,
            (v_item->>'q')::numeric*(v_item->>'c')::numeric, v_now, 'agent_custody', o.agent_id, o.id, 'delivery', v_id);
  END LOOP;

  INSERT INTO public.operation_audit_log (operation_id, user_id, action, after_data)
  VALUES (v_op, v_user, 'created', (SELECT to_jsonb(x) FROM public.operations x WHERE x.id = v_op));
  PERFORM public.dafter_refresh_order(o.id);
  RETURN v_id;
END $$;

-- ===== returns =====
CREATE OR REPLACE FUNCTION public.dafter_create_return(
  p_order_id uuid, p_source public.return_source, p_items jsonb, p_idempotency_key text,
  p_return_shipping numeric DEFAULT 0, p_agent_shipping_share numeric DEFAULT 0, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); o public.orders%ROWTYPE; v_id uuid; v_op uuid; v_item jsonb; pr record; v_oi uuid;
  v_qty numeric; v_avail numeric; v_value numeric := 0; v_cost numeric := 0; v_now timestamptz := now();
  v_lines jsonb := '[]'::jsonb; v_rs numeric := COALESCE(p_return_shipping,0); v_share numeric := COALESCE(p_agent_shipping_share,0);
  v_d numeric; v_rc numeric; v_r numeric; v_ship record;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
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
    v_value := v_value + v_qty * pr.unit_price; v_cost := v_cost + v_qty * pr.unit_cost;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('oi', pr.order_item_id, 'pid', pr.product_id, 'q', v_qty, 'p', pr.unit_price, 'c', pr.unit_cost));
  END LOOP;
  IF jsonb_array_length(v_lines) = 0 THEN RAISE EXCEPTION 'لا توجد كميات مرتجعة'; END IF;

  IF p_source = 'delivered' THEN
    INSERT INTO public.operations (user_id, type, status, context, beneficiary_id, total_amount, paid_amount, cost_amount, reference, notes, occurred_at, source)
    VALUES (v_user, 'sale_return', 'active', 'business', o.beneficiary_id, v_value, v_value, v_cost, 'order:' || o.order_no, COALESCE(p_notes,'مرتجع طلب رقم ' || o.order_no), v_now, 'dafter')
    RETURNING id INTO v_op;
  END IF;

  INSERT INTO public.order_returns (user_id, order_id, agent_id, beneficiary_id, source, return_value, return_shipping, agent_shipping_share, operation_id, notes, idempotency_key, occurred_at)
  VALUES (v_user, o.id, o.agent_id, o.beneficiary_id, p_source, v_value, v_rs, v_share, v_op, p_notes, p_idempotency_key, v_now) RETURNING id INTO v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    v_oi := NULL;
    IF v_op IS NOT NULL THEN
      INSERT INTO public.operation_items (operation_id, user_id, product_id, quantity, unit_price, unit_cost, total_price, total_cost)
      VALUES (v_op, v_user, (v_item->>'pid')::uuid, (v_item->>'q')::numeric, (v_item->>'p')::numeric, (v_item->>'c')::numeric,
              (v_item->>'q')::numeric*(v_item->>'p')::numeric, (v_item->>'q')::numeric*(v_item->>'c')::numeric) RETURNING id INTO v_oi;
    END IF;
    INSERT INTO public.order_return_items (return_id, user_id, order_item_id, product_id, quantity, unit_price, value)
    VALUES (v_id, v_user, (v_item->>'oi')::uuid, (v_item->>'pid')::uuid, (v_item->>'q')::numeric, (v_item->>'p')::numeric, (v_item->>'q')::numeric*(v_item->>'p')::numeric);
    IF p_source = 'custody' THEN
      INSERT INTO public.inventory_effects (user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
      VALUES (v_user, (v_item->>'pid')::uuid, -(v_item->>'q')::numeric, 'out', (v_item->>'c')::numeric, (v_item->>'q')::numeric*(v_item->>'c')::numeric, v_now, 'agent_custody', o.agent_id, o.id, 'return', v_id),
             (v_user, (v_item->>'pid')::uuid,  (v_item->>'q')::numeric, 'in',  (v_item->>'c')::numeric, (v_item->>'q')::numeric*(v_item->>'c')::numeric, v_now, 'warehouse', o.agent_id, o.id, 'return', v_id);
    ELSE
      INSERT INTO public.inventory_effects (operation_id, operation_item_id, user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
      VALUES (v_op, v_oi, v_user, (v_item->>'pid')::uuid, (v_item->>'q')::numeric, 'in', (v_item->>'c')::numeric, (v_item->>'q')::numeric*(v_item->>'c')::numeric, v_now, 'warehouse', o.agent_id, o.id, 'return', v_id);
    END IF;
  END LOOP;

  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
  VALUES (v_user, o.agent_id, 'return_value', -v_value, o.id, v_id, 'قيمة مرتجع طلب رقم ' || o.order_no, v_now);
  IF v_rs > 0 THEN
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
    VALUES (v_user, o.agent_id, 'return_shipping', -v_rs, o.id, v_id, 'شحن مرتجع مستحق للمندوب — طلب رقم ' || o.order_no, v_now);
  END IF;
  IF v_share > 0 THEN
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
    VALUES (v_user, o.agent_id, 'return_shipping', v_share, o.id, v_id, 'جزء شحن المرتجع يتحمله المندوب — طلب رقم ' || o.order_no, v_now);
  END IF;

  IF v_op IS NOT NULL THEN
    INSERT INTO public.operation_audit_log (operation_id, user_id, action, after_data)
    VALUES (v_op, v_user, 'created', (SELECT to_jsonb(x) FROM public.operations x WHERE x.id = v_op));
  END IF;

  PERFORM public.dafter_refresh_order(o.id);

  -- an order that was never delivered at all and came back fully: original shipping was not earned -> reverse it (new entry, history kept)
  SELECT COALESCE(sum(received_qty),0), COALESCE(sum(delivered_qty),0), COALESCE(sum(returned_custody_qty),0)
    INTO v_r, v_d, v_rc FROM public.order_item_progress WHERE order_id = o.id;
  IF p_source = 'custody' AND v_d = 0 AND v_rc = v_r THEN
    SELECT shipping_amount, shipping_rate_id, receipt_id INTO v_ship FROM public.agent_receipt_orders WHERE order_id = o.id;
    IF FOUND AND v_ship.shipping_amount <> 0 THEN
      INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, receipt_id, return_id, shipping_rate_id, description, occurred_at)
      VALUES (v_user, o.agent_id, 'receipt_shipping', v_ship.shipping_amount, o.id, v_ship.receipt_id, v_id, v_ship.shipping_rate_id,
              'عكس شحن طلب لم يُسلَّم — طلب رقم ' || o.order_no, v_now);
    END IF;
  END IF;
  RETURN v_id;
END $$;

-- ===== payments =====
CREATE OR REPLACE FUNCTION public.dafter_agent_payment(
  p_agent_id uuid, p_direction public.agent_payment_direction, p_amount numeric, p_idempotency_key text,
  p_order_id uuid DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF p_direction = 'from_agent' AND p_amount > GREATEST(v_bal,0) THEN
    RAISE EXCEPTION 'المبلغ (%) أكبر من المستحق على المندوب (%)', p_amount, GREATEST(v_bal,0); END IF;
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
END $$;

-- ===== discounts / penalties / adjustments =====
CREATE OR REPLACE FUNCTION public.dafter_agent_adjustment(
  p_agent_id uuid, p_kind public.agent_adjustment_kind, p_amount numeric, p_reason text, p_idempotency_key text,
  p_order_id uuid DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_id uuid; v_delta numeric; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  SELECT id INTO v_id FROM public.agent_adjustments WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF p_amount IS NULL OR p_amount = 0 THEN RAISE EXCEPTION 'المبلغ مطلوب'; END IF;
  IF p_kind IN ('discount','penalty') AND p_amount < 0 THEN RAISE EXCEPTION 'قيمة الخصم/الغرامة لازم تكون موجبة'; END IF;
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'السبب مطلوب'; END IF;
  IF p_order_id IS NOT NULL THEN
    PERFORM 1 FROM public.orders WHERE id = p_order_id AND agent_id = p_agent_id AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'الطلب لا يخص هذا المندوب'; END IF;
  END IF;
  -- sign: + = agent owes us more. discount lowers what he owes, penalty raises it, adjustment as entered
  v_delta := CASE p_kind WHEN 'discount' THEN -p_amount WHEN 'penalty' THEN p_amount ELSE p_amount END;
  INSERT INTO public.agent_adjustments (user_id, agent_id, kind, amount, reason, order_id, notes, idempotency_key, occurred_at)
  VALUES (v_user, p_agent_id, p_kind, p_amount, trim(p_reason), p_order_id, p_notes, p_idempotency_key, v_now) RETURNING id INTO v_id;
  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, adjustment_id, description, occurred_at)
  VALUES (v_user, p_agent_id, p_kind::text::public.agent_ledger_type, v_delta, p_order_id, v_id, trim(p_reason), v_now);
  RETURN v_id;
END $$;

-- ===== closing / settlement (independent of receipts) =====
CREATE OR REPLACE FUNCTION public.dafter_closing_preview(p_agent_id uuid, p_order_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); r jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  WITH inc AS (
    SELECT l.* FROM public.agent_ledger l
     LEFT JOIN public.orders o ON o.id = l.order_id
     WHERE l.agent_id = p_agent_id
       AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
       AND (l.order_id IS NULL OR l.order_id = ANY(COALESCE(p_order_ids,'{}')) OR o.settlement_status = 'closed')
  ), closed AS (
    SELECT COALESCE(sum(l.amount),0) s FROM public.agent_ledger l
     WHERE l.agent_id = p_agent_id AND EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
  )
  SELECT jsonb_build_object(
    'carried_balance', (SELECT s FROM closed),
    'orders_value', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='receipt_value'),0),
    'orders_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='receipt_shipping'),0),
    'returns_value', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='return_value'),0),
    'returns_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='return_shipping'),0),
    'adjustments_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type IN ('discount','penalty','adjustment')),0),
    'payments_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type IN ('payment_in','payment_out')),0),
    'entries_count', (SELECT count(*) FROM inc),
    'total_due', (SELECT s FROM closed) + COALESCE((SELECT sum(amount) FROM inc),0)
  ) INTO r;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.dafter_create_closing(
  p_agent_id uuid, p_order_ids uuid[], p_settled_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
    adjustments_total, payments_total, total_due, settled_amount, remaining_balance, notes, idempotency_key, occurred_at)
  VALUES (v_user, p_agent_id, (pv->>'carried_balance')::numeric, (pv->>'orders_value')::numeric, (pv->>'orders_shipping')::numeric,
    (pv->>'returns_value')::numeric, (pv->>'returns_shipping')::numeric, (pv->>'adjustments_total')::numeric, (pv->>'payments_total')::numeric,
    v_due, v_settled, v_due - sign(v_due) * v_settled, p_notes, p_idempotency_key, v_now)
  RETURNING id INTO v_id;

  INSERT INTO public.agent_closing_entries (closing_id, user_id, ledger_entry_id)
  SELECT v_id, v_user, l.id FROM public.agent_ledger l
    LEFT JOIN public.orders x ON x.id = l.order_id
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
END $$;

-- ledger / history is append-only
CREATE OR REPLACE FUNCTION public.dafter_block_history_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION 'الحركات التاريخية لا تُعدَّل ولا تُحذف — أنشئ حركة جديدة'; END $$;
CREATE TRIGGER agent_ledger_immutable BEFORE UPDATE OR DELETE ON public.agent_ledger FOR EACH ROW EXECUTE FUNCTION public.dafter_block_history_change();
CREATE TRIGGER agent_payments_immutable BEFORE UPDATE OR DELETE ON public.agent_payments FOR EACH ROW EXECUTE FUNCTION public.dafter_block_history_change();
CREATE TRIGGER agent_adjustments_immutable BEFORE UPDATE OR DELETE ON public.agent_adjustments FOR EACH ROW EXECUTE FUNCTION public.dafter_block_history_change();
CREATE TRIGGER agent_receipt_orders_immutable BEFORE UPDATE OR DELETE ON public.agent_receipt_orders FOR EACH ROW EXECUTE FUNCTION public.dafter_block_history_change();
CREATE TRIGGER shipping_rates_amount_immutable BEFORE DELETE ON public.shipping_rates FOR EACH ROW EXECUTE FUNCTION public.dafter_block_history_change();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'dafter_create_order(uuid,uuid,jsonb,text,text,text)',
    'dafter_order_action(uuid,text,uuid,date)',
    'dafter_set_shipping_rate(uuid,uuid,numeric)',
    'dafter_create_receipt(uuid,uuid[],numeric,text,text)',
    'dafter_record_delivery(uuid,jsonb,text,text)',
    'dafter_create_return(uuid,public.return_source,jsonb,text,numeric,numeric,text)',
    'dafter_agent_payment(uuid,public.agent_payment_direction,numeric,text,uuid,text)',
    'dafter_agent_adjustment(uuid,public.agent_adjustment_kind,numeric,text,text,uuid,text)',
    'dafter_closing_preview(uuid,uuid[])',
    'dafter_create_closing(uuid,uuid[],numeric,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
