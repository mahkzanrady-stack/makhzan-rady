DROP FUNCTION IF EXISTS public.dafter_create_return(uuid, public.return_source, jsonb, text, numeric, numeric, text);
CREATE OR REPLACE FUNCTION public.dafter_create_return(
  p_order_id uuid, p_source public.return_source, p_items jsonb, p_idempotency_key text,
  p_return_shipping numeric DEFAULT 0, p_agent_shipping_share numeric DEFAULT 0, p_notes text DEFAULT NULL, p_return_value numeric DEFAULT NULL)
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
  IF p_return_value IS NOT NULL THEN
    IF p_return_value < 0 THEN RAISE EXCEPTION 'قيمة المرتجع لا تكون سالبة'; END IF;
    v_value := p_return_value;
  END IF;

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