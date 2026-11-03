-- ========== helpers ==========
DROP INDEX IF EXISTS public.agent_ledger_return_value_once;
CREATE UNIQUE INDEX agent_ledger_return_value_once ON public.agent_ledger (return_id)
  WHERE entry_type = 'return_value' AND reversal_of IS NULL AND return_id IS NOT NULL AND superseded_at IS NULL;

CREATE OR REPLACE FUNCTION public.dafter_entry_active(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT l.superseded_at IS NULL AND l.reversal_of IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.agent_ledger z WHERE z.reversal_of = l.id)
    FROM public.agent_ledger l WHERE l.id = p_id
$$;

-- delivery -> one net entry (delivered value - shipping, shipping once per order)
CREATE OR REPLACE FUNCTION public.dafter_post_delivery_ledger(p_delivery_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.order_deliveries%ROWTYPE; o public.orders%ROWTYPE; v_ship numeric := 0; v_rate uuid; v_rcpt uuid; v_id uuid;
BEGIN
  SELECT * INTO d FROM public.order_deliveries WHERE id = p_delivery_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'التسليم غير موجود'; END IF;
  SELECT id INTO v_id FROM public.agent_ledger WHERE delivery_id = d.id AND entry_type = 'delivery_net' AND reversal_of IS NULL AND superseded_at IS NULL;
  IF FOUND THEN RETURN v_id; END IF;
  SELECT * INTO o FROM public.orders WHERE id = d.order_id;
  IF NOT EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = o.id AND l.entry_type = 'delivery_net'
                   AND COALESCE(l.shipping_amount,0) <> 0 AND public.dafter_entry_active(l.id)) THEN
    SELECT shipping_amount, shipping_rate_id, receipt_id INTO v_ship, v_rate, v_rcpt
      FROM public.agent_receipt_orders WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1;
    v_ship := COALESCE(v_ship, 0);
  END IF;
  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, gross_amount, shipping_amount, order_id, receipt_id, shipping_rate_id, delivery_id, description, occurred_at)
  VALUES (d.user_id, d.agent_id, 'delivery_net', d.value - v_ship, d.value, v_ship, o.id, v_rcpt, v_rate, d.id,
          'صافي تسليم طلب رقم ' || o.order_no || ' (قيمة ' || d.value || CASE WHEN v_ship <> 0 THEN ' − شحن ' || v_ship ELSE '' END || ')', d.occurred_at)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- received return -> only real money effects
CREATE OR REPLACE FUNCTION public.dafter_post_return_ledger(p_return_id uuid, p_now timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rt public.order_returns%ROWTYPE; o public.orders%ROWTYPE; v_items numeric; v_diff numeric; v_sender numeric;
BEGIN
  SELECT * INTO rt FROM public.order_returns WHERE id = p_return_id;
  IF EXISTS (SELECT 1 FROM public.agent_ledger WHERE return_id = rt.id AND reversal_of IS NULL AND superseded_at IS NULL) THEN RETURN; END IF;
  SELECT * INTO o FROM public.orders WHERE id = rt.order_id;
  SELECT COALESCE(sum(value),0) INTO v_items FROM public.order_return_items WHERE return_id = rt.id;
  IF rt.source = 'delivered' THEN
    -- goods came back instead of the money that was part of a delivered net value
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, gross_amount, order_id, return_id, description, occurred_at)
    VALUES (rt.user_id, rt.agent_id, 'return_value', -rt.return_value, -rt.return_value, o.id, rt.id, 'مرتجع بعد التسليم — طلب رقم ' || o.order_no, p_now);
  ELSE
    -- custody goods were never charged; only a manually agreed value differing from item prices is a money effect
    v_diff := rt.return_value - v_items;
    IF v_diff <> 0 THEN
      INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, gross_amount, order_id, return_id, description, occurred_at)
      VALUES (rt.user_id, rt.agent_id, 'return_value', -v_diff, -v_diff, o.id, rt.id, 'فرق قيمة مرتجع من العهدة (قيمة متفق عليها) — طلب رقم ' || o.order_no, p_now);
    END IF;
  END IF;
  v_sender := COALESCE(rt.return_shipping,0) - COALESCE(rt.agent_shipping_share,0);
  IF COALESCE(rt.return_shipping,0) > 0 THEN
    IF EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = o.id AND public.dafter_entry_active(l.id)
                 AND (l.entry_type = 'sender_shipping' OR (l.entry_type = 'return_shipping' AND l.amount < 0))) THEN
      RAISE EXCEPTION 'شحن على الراسل مسجل بالفعل لهذا الطلب — لا يُسجَّل مرتين';
    END IF;
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, return_id, description, occurred_at)
    VALUES (rt.user_id, rt.agent_id, 'sender_shipping', -v_sender, o.id, rt.id,
            'شحن على الراسل (يدوي) — طلب رقم ' || o.order_no || CASE WHEN rt.agent_shipping_share > 0 THEN ' بعد حصة المندوب ' || rt.agent_shipping_share ELSE '' END, p_now);
  END IF;
END $$;

-- ========== receipt: goods move only, no money debt ==========
CREATE OR REPLACE FUNCTION public.dafter_create_receipt(p_agent_id uuid, p_order_ids uuid[], p_paid_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_user uuid := auth.uid(); v_id uuid; v_oid uuid; o public.orders%ROWTYPE; v_rate public.shipping_rates%ROWTYPE;
  v_value numeric := 0; v_pieces numeric := 0; v_ship numeric := 0; v_net numeric; v_paid numeric := COALESCE(p_paid_amount,0);
  v_oval numeric; v_opcs numeric; v_pay uuid; it record; v_now timestamptz := clock_timestamp(); v_zone text;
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
  -- expected net if everything is delivered (an estimate, not a debt)
  v_net := v_value - v_ship;
  IF v_paid > GREATEST(v_net,0) THEN RAISE EXCEPTION 'المدفوع مقدمًا (%) أكبر من الصافي المتوقع (%)', v_paid, v_net; END IF;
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
    UPDATE public.orders SET agent_id = p_agent_id, status = 'received', is_postponed = false, postponed_until = NULL WHERE id = o.id;
  END LOOP;
  IF v_paid > 0 THEN
    INSERT INTO public.agent_payments (user_id, agent_id, direction, amount, receipt_id, notes, idempotency_key, occurred_at)
    VALUES (v_user, p_agent_id, 'from_agent', v_paid, v_id, 'دفعة مقدمة وقت الاستلام', p_idempotency_key || ':pay', v_now) RETURNING id INTO v_pay;
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, receipt_id, payment_id, description, occurred_at)
    VALUES (v_user, p_agent_id, 'payment_in', -v_paid, v_id, v_pay, 'دفعة مقدمة وقت الاستلام', v_now);
    INSERT INTO public.cash_effects (user_id, amount_delta, context, occurred_at, agent_id, source_type, source_id)
    VALUES (v_user, v_paid, 'business', v_now, p_agent_id, 'agent_payment', v_pay);
  END IF;
  RETURN v_id;
END $function$;

-- ========== delivery: post net entry ==========
CREATE OR REPLACE FUNCTION public.dafter_record_delivery(p_order_id uuid, p_items jsonb, p_idempotency_key text, p_notes text DEFAULT NULL::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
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
  PERFORM public.dafter_post_delivery_ledger(v_id);
  PERFORM public.dafter_refresh_order(o.id);
  RETURN v_id;
END $function$;

-- ========== returns ==========
CREATE OR REPLACE FUNCTION public.dafter_post_return_effects(p_return_id uuid, p_now timestamp with time zone)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE rt public.order_returns%ROWTYPE; o public.orders%ROWTYPE; it record; v_op uuid; v_oi uuid; v_cost numeric := 0;
BEGIN
  SELECT * INTO rt FROM public.order_returns WHERE id = p_return_id;
  SELECT * INTO o FROM public.orders WHERE id = rt.order_id;
  IF EXISTS (SELECT 1 FROM public.inventory_effects WHERE source_type = 'return' AND source_id = rt.id) THEN RETURN; END IF;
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
  IF v_op IS NOT NULL THEN
    INSERT INTO public.operation_audit_log (operation_id, user_id, action, after_data)
    VALUES (v_op, rt.user_id, 'created', (SELECT to_jsonb(x) FROM public.operations x WHERE x.id = v_op));
  END IF;
  PERFORM public.dafter_post_return_ledger(rt.id, p_now);
END $function$;

CREATE OR REPLACE FUNCTION public.dafter_create_return(p_order_id uuid, p_source return_source, p_items jsonb, p_idempotency_key text, p_receipt_status text, p_return_shipping numeric DEFAULT 0, p_agent_shipping_share numeric DEFAULT 0, p_notes text DEFAULT NULL::text, p_return_value numeric DEFAULT NULL::numeric)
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
  IF v_rs < 0 OR v_share < 0 OR v_share > v_rs THEN RAISE EXCEPTION 'قيم شحن على الراسل غير صحيحة (حصة المندوب لا تتجاوز المبلغ)'; END IF;
  IF v_rs > 0 AND (EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = o.id AND public.dafter_entry_active(l.id)
                            AND (l.entry_type = 'sender_shipping' OR (l.entry_type = 'return_shipping' AND l.amount < 0)))
                   OR EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = o.id AND voided_at IS NULL AND receipt_status = 'pending_receipt' AND return_shipping > 0)) THEN
    RAISE EXCEPTION 'شحن على الراسل مسجل بالفعل لهذا الطلب — لا يُسجَّل مرتين';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'اختار المنتجات المرتجعة'; END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_item->>'quantity')::numeric,0);
    IF v_qty = 0 THEN CONTINUE; END IF;
    IF v_qty < 0 THEN RAISE EXCEPTION 'الكمية لا تكون سالبة'; END IF;
    SELECT * INTO pr FROM public.order_item_progress WHERE order_item_id = (v_item->>'order_item_id')::uuid AND order_id = o.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'سطر لا يتبع الطلب'; END IF;
    IF EXISTS (SELECT 1 FROM public.order_return_items ri JOIN public.order_returns rr ON rr.id = ri.return_id
                WHERE rr.order_id = o.id AND rr.receipt_status = 'pending_receipt' AND rr.voided_at IS NULL AND ri.order_item_id = pr.order_item_id) THEN
      RAISE EXCEPTION 'يوجد مرتجع معلّق لم يُستلم لنفس المنتج في هذا الطلب — استلم المرتجع الموجود بدل إنشاء مرتجع جديد';
    END IF;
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

-- ========== sender shipping (manual, one per order) ==========
CREATE OR REPLACE FUNCTION public.dafter_set_sender_shipping(p_order_id uuid, p_amount numeric, p_idempotency_key text, p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_user uuid := auth.uid(); o public.orders%ROWTYPE; v_id uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  SELECT id INTO v_id FROM public.agent_ledger WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'مبلغ شحن على الراسل لازم يكون أكبر من صفر'; END IF;
  SELECT * INTO o FROM public.orders WHERE id = p_order_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND OR o.agent_id IS NULL THEN RAISE EXCEPTION 'الطلب غير موجود أو غير مسند لمندوب'; END IF;
  IF EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = o.id AND public.dafter_entry_active(l.id)
               AND (l.entry_type = 'sender_shipping' OR (l.entry_type = 'return_shipping' AND l.amount < 0))) THEN
    RAISE EXCEPTION 'شحن على الراسل مسجل بالفعل لهذا الطلب — لا يُسجَّل مرتين';
  END IF;
  INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, idempotency_key, description, occurred_at)
  VALUES (v_user, o.agent_id, 'sender_shipping', -p_amount, o.id, p_idempotency_key,
          COALESCE(NULLIF(trim(p_notes),''), 'شحن على الراسل (يدوي) — طلب رقم ' || o.order_no), now())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- allow reversing a mistaken manual sender-shipping entry
CREATE OR REPLACE FUNCTION public.dafter_reverse_ledger_entry(p_entry_id uuid, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_user uuid := auth.uid(); l public.agent_ledger%ROWTYPE; v_id uuid; v_pay uuid; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'سبب العكس مطلوب'; END IF;
  SELECT * INTO l FROM public.agent_ledger WHERE id = p_entry_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'القيد غير موجود'; END IF;
  IF l.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'لا يمكن عكس قيد عكسي'; END IF;
  IF l.superseded_at IS NOT NULL THEN RAISE EXCEPTION 'قيد مستبدل بالنموذج الصافي — لا يُعكس'; END IF;
  IF EXISTS (SELECT 1 FROM public.agent_ledger WHERE reversal_of = l.id) THEN RAISE EXCEPTION 'هذا القيد تم عكسه من قبل'; END IF;
  IF l.entry_type::text NOT IN ('discount','penalty','adjustment','settlement','payment_in','payment_out','sender_shipping') THEN
    RAISE EXCEPTION 'هذا النوع من القيود يُصحح من مصدره (التسليم/المرتجع) وليس بالعكس المباشر'; END IF;
  IF l.entry_type = 'sender_shipping' AND l.return_id IS NOT NULL THEN RAISE EXCEPTION 'شحن على الراسل المسجل مع مرتجع يُلغى بإلغاء المرتجع'; END IF;
  IF l.closing_id IS NOT NULL THEN RAISE EXCEPTION 'قيد تسوية تقفيل: استخدم عكس التقفيل'; END IF;
  IF EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id) THEN
    RAISE EXCEPTION 'الحركة غير مؤهلة للعكس: داخلة في تقفيل معتمد — اعكس التقفيل أولًا أو سجّل تعديلًا'; END IF;
  IF l.entry_type IN ('payment_in','payment_out') THEN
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

-- ========== settlement status ==========
CREATE OR REPLACE FUNCTION public.dafter_recompute_settlement(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r numeric; d numeric; rc numeric; v_settle public.order_settlement_status; v_pending boolean; v_open boolean; v_any_closed boolean;
BEGIN
  SELECT COALESCE(sum(received_qty),0), COALESCE(sum(delivered_qty),0), COALESCE(sum(returned_custody_qty),0)
    INTO r, d, rc FROM public.order_item_progress WHERE order_id = p_order_id;
  IF r = 0 OR r - d - rc > 0 THEN v_settle := 'not_due';
  ELSE
    v_open := EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = p_order_id AND l.superseded_at IS NULL
                        AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
                        AND NOT EXISTS (SELECT 1 FROM public.agent_ledger z WHERE (z.reversal_of = l.id OR z.id = l.reversal_of)
                                          AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e2 WHERE e2.ledger_entry_id = z.id)));
    v_pending := EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = p_order_id AND receipt_status = 'pending_receipt' AND voided_at IS NULL);
    v_any_closed := EXISTS (SELECT 1 FROM public.agent_ledger l JOIN public.agent_closing_entries e ON e.ledger_entry_id = l.id WHERE l.order_id = p_order_id);
    IF v_open THEN v_settle := 'due';
    ELSIF v_pending THEN v_settle := 'held';
    ELSE v_settle := 'closed'; -- nothing open: settled, or nothing was ever owed (e.g. full custody return)
    END IF;
  END IF;
  UPDATE public.orders SET settlement_status = v_settle,
         closed_at = CASE WHEN v_settle = 'closed' THEN COALESCE(closed_at, now()) ELSE NULL END
   WHERE id = p_order_id AND settlement_status IS DISTINCT FROM v_settle;
END $function$;

-- ========== closing ==========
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
     WHERE l.agent_id = p_agent_id AND l.superseded_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
       AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND o.settlement_status = 'due'))
  ), closed AS (
    SELECT COALESCE(sum(l.amount),0) s FROM public.agent_ledger l
     WHERE l.agent_id = p_agent_id AND EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
  ), pend AS (
    SELECT COALESCE(sum(return_value),0) v, count(*) c FROM public.order_returns
     WHERE agent_id = p_agent_id AND receipt_status = 'pending_receipt' AND voided_at IS NULL
  ), tot AS (
    SELECT (SELECT s FROM closed) + COALESCE((SELECT sum(amount) FROM inc),0) AS due
  )
  SELECT jsonb_build_object(
    'carried_balance', (SELECT s FROM closed),
    'net_operations_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='delivery_net'),0),
    'gross_value', COALESCE((SELECT sum(gross_amount) FROM inc WHERE et='delivery_net'),0),
    'shipping_total', COALESCE((SELECT sum(shipping_amount) FROM inc WHERE et='delivery_net'),0),
    'legacy_total', COALESCE((SELECT sum(amount) FROM inc WHERE et IN ('receipt_value','receipt_shipping')),0),
    'orders_value', COALESCE((SELECT sum(gross_amount) FROM inc WHERE et='delivery_net'),0),
    'orders_shipping', -COALESCE((SELECT sum(shipping_amount) FROM inc WHERE et='delivery_net'),0),
    'returns_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value'),0),
    'returns_full_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND is_full_return),0),
    'returns_partial_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND NOT COALESCE(is_full_return,false)),0),
    'returns_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_shipping'),0),
    'sender_shipping_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='sender_shipping' OR (et='return_shipping' AND amount < 0)),0),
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
    'pending_hold_value', 0,
    'total_due', (SELECT due FROM tot),
    'collectible_due', (SELECT due FROM tot)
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
    IF o.settlement_status <> 'due' THEN RAISE EXCEPTION 'الطلب رقم % لا يوجد عليه ما يُقفَّل الآن', o.order_no; END IF;
  END LOOP;
  pv := public.dafter_closing_preview(p_agent_id, p_order_ids);
  IF (pv->>'entries_count')::int = 0 AND (pv->>'total_due')::numeric = 0 THEN RAISE EXCEPTION 'لا يوجد ما يُقفَّل'; END IF;
  v_due := (pv->>'total_due')::numeric;
  IF v_settled > abs(v_due) THEN RAISE EXCEPTION 'المبلغ المسدد (%) أكبر من صافي المستحق (%)', v_settled, abs(v_due); END IF;
  INSERT INTO public.agent_closings (user_id, agent_id, carried_balance, orders_value, orders_shipping, returns_value, returns_shipping,
    adjustments_total, payments_total, total_due, settled_amount, remaining_balance, notes, idempotency_key, occurred_at,
    returns_full_value, returns_partial_value, discounts_total, penalties_total, manual_adjustments_total, payments_in_total, payments_out_total,
    net_operations_value, gross_value, shipping_total, sender_shipping_total)
  VALUES (v_user, p_agent_id, (pv->>'carried_balance')::numeric, (pv->>'orders_value')::numeric, (pv->>'orders_shipping')::numeric,
    (pv->>'returns_value')::numeric, (pv->>'returns_shipping')::numeric, (pv->>'adjustments_total')::numeric, (pv->>'payments_total')::numeric,
    v_due, v_settled, v_due - sign(v_due) * v_settled, p_notes, p_idempotency_key, v_now,
    (pv->>'returns_full_value')::numeric, (pv->>'returns_partial_value')::numeric, (pv->>'discounts_total')::numeric,
    (pv->>'penalties_total')::numeric, (pv->>'manual_adjustments_total')::numeric, (pv->>'payments_in_total')::numeric, (pv->>'payments_out_total')::numeric,
    (pv->>'net_operations_value')::numeric, (pv->>'gross_value')::numeric, (pv->>'shipping_total')::numeric, (pv->>'sender_shipping_total')::numeric)
  RETURNING id INTO v_id;
  INSERT INTO public.agent_closing_entries (closing_id, user_id, ledger_entry_id)
  SELECT v_id, v_user, l.id FROM public.agent_ledger l LEFT JOIN public.orders x ON x.id = l.order_id
   WHERE l.agent_id = p_agent_id AND l.superseded_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
     AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND x.settlement_status = 'due'));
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

CREATE OR REPLACE FUNCTION public.dafter_closing_detail(p_closing_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_user uuid := auth.uid(); r jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM 1 FROM public.agent_closings WHERE id = p_closing_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'التقفيل غير موجود'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'entry_type', l.entry_type, 'amount', l.amount, 'gross_amount', l.gross_amount, 'shipping_amount', l.shipping_amount,
           'description', l.description, 'occurred_at', l.occurred_at, 'user_id', l.user_id, 'order_id', l.order_id) ORDER BY l.occurred_at), '[]'::jsonb)
    INTO r
    FROM public.agent_closing_entries e JOIN public.agent_ledger l ON l.id = e.ledger_entry_id
   WHERE e.closing_id = p_closing_id;
  RETURN r;
END $function$;

-- ========== views ==========
CREATE OR REPLACE VIEW public.agent_balances WITH (security_invoker = true) AS
SELECT a.id AS agent_id, a.user_id,
       COALESCE(sum(l.amount) FILTER (WHERE l.superseded_at IS NULL), 0)::numeric AS balance
  FROM public.agents a LEFT JOIN public.agent_ledger l ON l.agent_id = a.id
 GROUP BY a.id, a.user_id;

CREATE OR REPLACE VIEW public.order_financials WITH (security_invoker = true) AS
SELECT o.id AS order_id, o.user_id, o.agent_id,
  COALESCE(sum(l.gross_amount) FILTER (WHERE l.entry_type = 'delivery_net'),0) AS delivered_gross,
  COALESCE(sum(l.shipping_amount) FILTER (WHERE l.entry_type = 'delivery_net'),0) AS shipping,
  COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'delivery_net'),0) AS net_operations,
  COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'return_value'),0) AS returns_effect,
  COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'sender_shipping' OR (l.entry_type = 'return_shipping' AND l.amount < 0)),0) AS sender_shipping,
  COALESCE(sum(l.amount) FILTER (WHERE l.entry_type IN ('receipt_value','receipt_shipping')),0) AS legacy_effect,
  COALESCE(sum(l.amount),0) AS net_total,
  COALESCE(sum(l.amount) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)),0) AS open_net
FROM public.orders o
LEFT JOIN public.agent_ledger l ON l.order_id = o.id AND l.superseded_at IS NULL
GROUP BY o.id, o.user_id, o.agent_id;

-- one row per ledger entry that carries a shipping cost (normal vs sender kept apart)
CREATE OR REPLACE VIEW public.shipping_costs WITH (security_invoker = true) AS
SELECT l.id, l.user_id, l.agent_id, l.order_id, l.occurred_at,
  CASE WHEN l.entry_type = 'delivery_net' THEN COALESCE(l.shipping_amount,0)
       WHEN l.entry_type = 'receipt_shipping' THEN -l.amount ELSE 0 END AS normal_shipping,
  CASE WHEN l.entry_type = 'sender_shipping' THEN -l.amount
       WHEN l.entry_type = 'return_shipping' THEN -l.amount ELSE 0 END AS sender_shipping
FROM public.agent_ledger l
WHERE l.superseded_at IS NULL AND l.entry_type IN ('delivery_net','receipt_shipping','sender_shipping','return_shipping');

GRANT SELECT ON public.agent_balances, public.order_financials, public.shipping_costs TO authenticated;

-- ========== convert open old-style orders (never touches closed entries or order #38) ==========
DO $$
DECLARE v_ids uuid[]; d record; rt record; v_now timestamptz := now();
BEGIN
  SELECT COALESCE(array_agg(o.id), '{}') INTO v_ids FROM public.orders o
   WHERE o.order_no <> 38
     AND EXISTS (SELECT 1 FROM public.agent_ledger l WHERE l.order_id = o.id AND l.superseded_at IS NULL
                   AND l.entry_type IN ('receipt_value','receipt_shipping','return_value','return_shipping'))
     AND NOT EXISTS (SELECT 1 FROM public.agent_ledger l JOIN public.agent_closing_entries e ON e.ledger_entry_id = l.id WHERE l.order_id = o.id);
  IF array_length(v_ids,1) IS NULL THEN RETURN; END IF;

  ALTER TABLE public.agent_ledger DISABLE TRIGGER agent_ledger_immutable;
  UPDATE public.agent_ledger SET superseded_at = v_now, superseded_reason = 'ترحيل للنموذج الصافي — القيمة الإجمالية لم تعد دينًا على المندوب'
   WHERE order_id = ANY(v_ids) AND superseded_at IS NULL
     AND entry_type IN ('receipt_value','receipt_shipping','return_value','return_shipping');
  ALTER TABLE public.agent_ledger ENABLE TRIGGER agent_ledger_immutable;

  FOR d IN SELECT id FROM public.order_deliveries WHERE order_id = ANY(v_ids) ORDER BY occurred_at, created_at LOOP
    PERFORM public.dafter_post_delivery_ledger(d.id);
  END LOOP;
  FOR rt IN SELECT id, COALESCE(received_at, occurred_at) ts FROM public.order_returns
             WHERE order_id = ANY(v_ids) AND receipt_status = 'received' AND voided_at IS NULL ORDER BY occurred_at LOOP
    PERFORM public.dafter_post_return_ledger(rt.id, rt.ts);
  END LOOP;
  FOREACH d.id IN ARRAY v_ids LOOP
    PERFORM public.dafter_refresh_order(d.id);
  END LOOP;
END $$;