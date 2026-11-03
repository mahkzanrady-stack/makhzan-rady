CREATE OR REPLACE FUNCTION public.create_operation(p_type operation_type, p_items jsonb DEFAULT '[]'::jsonb, p_paid_amount numeric DEFAULT 0, p_total_amount numeric DEFAULT NULL::numeric, p_beneficiary_id uuid DEFAULT NULL::uuid, p_parent_operation_id uuid DEFAULT NULL::uuid, p_context tx_context DEFAULT 'business'::tx_context, p_occurred_at timestamp with time zone DEFAULT now(), p_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := COALESCE(auth.uid(), p_user_id);
  v_op_id uuid; v_item jsonb; v_product public.products%ROWTYPE;
  v_qty numeric; v_unit_price numeric; v_unit_cost numeric;
  v_total_price numeric := 0; v_total_cost numeric := 0; v_total numeric;
  v_paid numeric := COALESCE(p_paid_amount, 0); v_remaining numeric;
  v_item_count int := 0; v_cash numeric := 0;
  v_party_kind public.party_effect_kind; v_party_delta numeric := 0;
  v_item_id uuid; v_delta numeric; v_direction public.inventory_direction;
  v_requires_items boolean; v_forbids_items boolean;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'create_operation: no authenticated user'; END IF;
  IF p_type IS NULL THEN RAISE EXCEPTION 'create_operation: operation type is required'; END IF;
  IF v_paid < 0 THEN RAISE EXCEPTION 'create_operation: paid amount cannot be negative'; END IF;

  v_requires_items := p_type IN ('sale','purchase','sale_return','purchase_return','stock_adjustment','damage');
  v_forbids_items  := p_type IN ('customer_payment','supplier_payment','expense','other_income','money_in');

  p_items := COALESCE(p_items, '[]'::jsonb);
  IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'create_operation: items must be a json array'; END IF;
  v_item_count := jsonb_array_length(p_items);
  IF v_requires_items AND v_item_count = 0 THEN RAISE EXCEPTION 'create_operation: operation type % requires at least one item', p_type; END IF;
  IF v_forbids_items AND v_item_count > 0 THEN RAISE EXCEPTION 'create_operation: operation type % cannot contain items', p_type; END IF;

  IF p_type = 'money_in' THEN
    IF v_paid <= 0 THEN RAISE EXCEPTION 'أموال داخلة: المبلغ يجب أن يكون أكبر من صفر'; END IF;
    IF p_parent_operation_id IS NOT NULL THEN RAISE EXCEPTION 'أموال داخلة لا تُربط بفاتورة أو عملية أخرى'; END IF;
    IF p_total_amount IS NOT NULL AND p_total_amount <> v_paid THEN RAISE EXCEPTION 'أموال داخلة: المبلغ كامل يدخل الخزينة'; END IF;
  END IF;

  IF p_beneficiary_id IS NOT NULL THEN
    PERFORM 1 FROM public.beneficiaries b WHERE b.id = p_beneficiary_id AND b.user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'create_operation: invalid beneficiary'; END IF;
  END IF;
  IF p_type IN ('customer_payment','supplier_payment') AND p_beneficiary_id IS NULL THEN
    RAISE EXCEPTION 'create_operation: % requires a party', p_type;
  END IF;
  IF p_parent_operation_id IS NOT NULL THEN
    PERFORM 1 FROM public.operations o WHERE o.id = p_parent_operation_id AND o.user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'create_operation: invalid parent operation'; END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'create_operation: invalid product %', v_item->>'product_id'; END IF;
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    IF v_qty = 0 THEN RAISE EXCEPTION 'create_operation: quantity cannot be zero'; END IF;
    IF v_qty < 0 AND p_type <> 'stock_adjustment' THEN RAISE EXCEPTION 'create_operation: quantity cannot be negative for %', p_type; END IF;
    v_unit_price := COALESCE((v_item->>'unit_price')::numeric, v_product.sale_price);
    v_unit_cost  := COALESCE((v_item->>'unit_cost')::numeric, v_product.purchase_price);
    IF v_unit_price < 0 OR v_unit_cost < 0 THEN RAISE EXCEPTION 'create_operation: prices cannot be negative'; END IF;
    v_total_price := v_total_price + (abs(v_qty) * v_unit_price);
    v_total_cost  := v_total_cost  + (abs(v_qty) * v_unit_cost);
  END LOOP;

  IF v_requires_items THEN v_total := COALESCE(p_total_amount, v_total_price);
  ELSE v_total := COALESCE(p_total_amount, v_paid); END IF;
  IF v_total < 0 THEN RAISE EXCEPTION 'create_operation: total amount cannot be negative'; END IF;
  IF v_paid > v_total THEN RAISE EXCEPTION 'create_operation: paid amount (%) cannot exceed total amount (%)', v_paid, v_total; END IF;
  v_remaining := v_total - v_paid;
  IF v_remaining > 0 AND p_type IN ('sale','purchase') AND p_beneficiary_id IS NULL THEN
    RAISE EXCEPTION 'create_operation: a party is required when an amount stays outstanding';
  END IF;

  INSERT INTO public.operations (user_id, type, status, context, beneficiary_id, parent_operation_id,
    total_amount, paid_amount, cost_amount, reference, notes, occurred_at)
  VALUES (v_user, p_type, 'active', p_context, p_beneficiary_id, p_parent_operation_id,
    v_total, v_paid, v_total_cost, p_reference, p_notes, COALESCE(p_occurred_at, now()))
  RETURNING id INTO v_op_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    v_unit_price := COALESCE((v_item->>'unit_price')::numeric, v_product.sale_price);
    v_unit_cost  := COALESCE((v_item->>'unit_cost')::numeric, v_product.purchase_price);
    INSERT INTO public.operation_items (operation_id, user_id, product_id, quantity, unit_price, unit_cost, total_price, total_cost, notes)
    VALUES (v_op_id, v_user, v_product.id, v_qty, v_unit_price, v_unit_cost, abs(v_qty) * v_unit_price, abs(v_qty) * v_unit_cost, v_item->>'notes')
    RETURNING id INTO v_item_id;
    v_delta := CASE p_type
      WHEN 'sale' THEN -abs(v_qty) WHEN 'damage' THEN -abs(v_qty) WHEN 'purchase_return' THEN -abs(v_qty)
      WHEN 'purchase' THEN abs(v_qty) WHEN 'sale_return' THEN abs(v_qty) WHEN 'opening_balance' THEN abs(v_qty)
      ELSE v_qty END;
    v_direction := CASE WHEN p_type = 'stock_adjustment' THEN 'adjustment'::public.inventory_direction
      WHEN v_delta > 0 THEN 'in'::public.inventory_direction ELSE 'out'::public.inventory_direction END;
    INSERT INTO public.inventory_effects (operation_id, operation_item_id, user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at)
    VALUES (v_op_id, v_item_id, v_user, v_product.id, v_delta, v_direction, v_unit_cost, abs(v_qty) * v_unit_cost, COALESCE(p_occurred_at, now()));
  END LOOP;

  v_cash := CASE p_type
    WHEN 'sale' THEN v_paid WHEN 'sale_return' THEN -v_paid
    WHEN 'purchase' THEN -v_paid WHEN 'purchase_return' THEN v_paid
    WHEN 'customer_payment' THEN v_paid WHEN 'supplier_payment' THEN -v_paid
    WHEN 'expense' THEN -v_paid WHEN 'other_income' THEN v_paid
    WHEN 'money_in' THEN v_paid
    ELSE 0 END;
  IF v_cash <> 0 THEN
    INSERT INTO public.cash_effects (operation_id, user_id, amount_delta, context, occurred_at)
    VALUES (v_op_id, v_user, v_cash, p_context, COALESCE(p_occurred_at, now()));
  END IF;

  -- money_in: المستفيد مرجعي فقط — لا أثر على رصيده
  IF p_beneficiary_id IS NOT NULL AND p_type <> 'money_in' THEN
    CASE p_type
      WHEN 'sale' THEN v_party_kind := 'customer_receivable'; v_party_delta := v_remaining;
      WHEN 'sale_return' THEN v_party_kind := 'customer_receivable'; v_party_delta := -v_remaining;
      WHEN 'customer_payment' THEN v_party_kind := 'customer_receivable'; v_party_delta := -v_paid;
      WHEN 'purchase' THEN v_party_kind := 'supplier_payable'; v_party_delta := v_remaining;
      WHEN 'purchase_return' THEN v_party_kind := 'supplier_payable'; v_party_delta := -v_remaining;
      WHEN 'supplier_payment' THEN v_party_kind := 'supplier_payable'; v_party_delta := -v_paid;
      ELSE v_party_delta := 0;
    END CASE;
    IF v_party_delta <> 0 THEN
      INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
      VALUES (v_op_id, v_user, p_beneficiary_id, v_party_kind, v_party_delta, COALESCE(p_occurred_at, now()));
    END IF;
  END IF;

  INSERT INTO public.operation_audit_log (operation_id, user_id, action, before_data, after_data)
  VALUES (v_op_id, v_user, 'created', NULL, (SELECT to_jsonb(o) FROM public.operations o WHERE o.id = v_op_id));
  RETURN v_op_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_operation_effects()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE v_type public.operation_type;
BEGIN
  SELECT type INTO v_type FROM public.operations WHERE id = NEW.operation_id;
  IF v_type IN ('customer_payment','supplier_payment','expense','other_income','money_in') THEN
    RAISE EXCEPTION 'operation type % cannot produce inventory effects', v_type;
  END IF;
  RETURN NEW;
END;
$function$;

-- أموال داخلة: غلاف فوق create_operation يضيف التصنيف الإلزامي
CREATE OR REPLACE FUNCTION public.create_money_in(p_amount numeric, p_category text, p_notes text, p_beneficiary_id uuid DEFAULT NULL, p_context tx_context DEFAULT 'business')
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'غير مسجل الدخول'; END IF;
  IF p_category IS NULL OR p_category NOT IN ('سداد سلفة','خدمة','اتفاق أو صفقة','أخرى') THEN
    RAISE EXCEPTION 'أموال داخلة: اختر التصنيف';
  END IF;
  IF p_notes IS NULL OR btrim(p_notes) = '' THEN RAISE EXCEPTION 'أموال داخلة: البيان إلزامي'; END IF;
  v_id := public.create_operation(p_type := 'money_in', p_paid_amount := p_amount,
    p_beneficiary_id := p_beneficiary_id, p_context := p_context,
    p_reference := p_category, p_notes := btrim(p_notes));
  UPDATE public.operations SET category = p_category WHERE id = v_id;
  RETURN v_id;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.create_money_in(numeric, text, text, uuid, tx_context) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.create_money_in(numeric, text, text, uuid, tx_context) TO authenticated;