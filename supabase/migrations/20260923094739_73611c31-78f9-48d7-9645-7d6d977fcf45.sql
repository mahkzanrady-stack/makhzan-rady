CREATE OR REPLACE FUNCTION public.create_sale_return(
  p_parent_operation_id uuid,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_shipping_commission numeric DEFAULT 0,
  p_occurred_at timestamptz DEFAULT now(),
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := COALESCE(auth.uid(), p_user_id);
  v_sale public.operations%ROWTYPE;
  v_item jsonb;
  v_items jsonb := '[]'::jsonb;
  v_pid uuid;
  v_qty numeric;
  v_price numeric;
  v_cost numeric;
  v_sold numeric;
  v_returned numeric;
  v_total numeric := 0;
  v_prev_value numeric := 0;
  v_prev_refund numeric := 0;
  v_available numeric := 0;
  v_refund numeric := 0;
  v_netted numeric := 0;
  v_commission numeric := COALESCE(p_shipping_commission, 0);
  v_return_id uuid;
  v_exp_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'create_sale_return: no authenticated user';
  END IF;
  IF v_commission < 0 THEN
    RAISE EXCEPTION 'create_sale_return: shipping commission cannot be negative';
  END IF;

  SELECT * INTO v_sale FROM public.operations
   WHERE id = p_parent_operation_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'create_sale_return: sale operation not found';
  END IF;
  IF v_sale.type <> 'sale' OR v_sale.status <> 'active' THEN
    RAISE EXCEPTION 'create_sale_return: parent operation must be an active sale';
  END IF;

  p_items := COALESCE(p_items, '[]'::jsonb);
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'create_sale_return: at least one item is required';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_pid := (v_item->>'product_id')::uuid;
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'create_sale_return: quantity must be positive';
    END IF;

    SELECT COALESCE(sum(oi.quantity), 0), max(oi.unit_price), max(oi.unit_cost)
      INTO v_sold, v_price, v_cost
      FROM public.operation_items oi
     WHERE oi.operation_id = v_sale.id AND oi.product_id = v_pid;
    IF v_sold <= 0 THEN
      RAISE EXCEPTION 'create_sale_return: product % was not part of the sale', v_pid;
    END IF;

    SELECT COALESCE(sum(oi.quantity), 0) INTO v_returned
      FROM public.operation_items oi
      JOIN public.operations o ON o.id = oi.operation_id
     WHERE o.parent_operation_id = v_sale.id
       AND o.type = 'sale_return'
       AND o.status = 'active'
       AND oi.product_id = v_pid;

    IF v_qty > (v_sold - v_returned) THEN
      RAISE EXCEPTION 'create_sale_return: returned quantity (%) exceeds remaining sold quantity (%)', v_qty, (v_sold - v_returned);
    END IF;

    v_price := COALESCE((v_item->>'unit_price')::numeric, v_price);
    v_cost  := COALESCE((v_item->>'unit_cost')::numeric, v_cost);
    v_total := v_total + (v_qty * v_price);

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid,
      'quantity', v_qty,
      'unit_price', v_price,
      'unit_cost', v_cost,
      'notes', v_item->>'notes'
    ));
  END LOOP;

  SELECT COALESCE(sum(o.total_amount), 0), COALESCE(sum(o.paid_amount), 0)
    INTO v_prev_value, v_prev_refund
    FROM public.operations o
   WHERE o.parent_operation_id = v_sale.id
     AND o.type = 'sale_return'
     AND o.status = 'active';

  IF v_total > (v_sale.total_amount - v_prev_value) THEN
    RAISE EXCEPTION 'create_sale_return: return value (%) exceeds remaining sale value (%)', v_total, (v_sale.total_amount - v_prev_value);
  END IF;

  -- cash actually refundable = what the party paid, minus refunds already given
  v_available := GREATEST(v_sale.paid_amount - v_prev_refund, 0);
  v_available := LEAST(v_available, v_total);
  v_refund := GREATEST(v_available - v_commission, 0);
  v_netted := v_available - v_refund; -- commission withheld from the refund

  v_return_id := public.create_operation(
    p_type := 'sale_return',
    p_items := v_items,
    p_paid_amount := v_refund,
    p_total_amount := v_total,
    p_beneficiary_id := v_sale.beneficiary_id,
    p_parent_operation_id := v_sale.id,
    p_context := v_sale.context,
    p_occurred_at := COALESCE(p_occurred_at, now()),
    p_reference := p_reference,
    p_notes := p_notes,
    p_user_id := v_user
  );

  IF v_commission > 0 THEN
    v_exp_id := public.create_operation(
      p_type := 'expense',
      p_items := '[]'::jsonb,
      p_paid_amount := 0,
      p_total_amount := v_commission,
      p_beneficiary_id := v_sale.beneficiary_id,
      p_parent_operation_id := v_return_id,
      p_context := v_sale.context,
      p_occurred_at := COALESCE(p_occurred_at, now()),
      p_reference := 'shipping_commission',
      p_notes := COALESCE(p_notes, 'shipping commission'),
      p_user_id := v_user
    );

    -- the withheld part of the refund must not stay as a party balance
    IF v_netted <> 0 AND v_sale.beneficiary_id IS NOT NULL THEN
      INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
      VALUES (v_exp_id, v_user, v_sale.beneficiary_id, 'customer_receivable', v_netted, COALESCE(p_occurred_at, now()));
    END IF;
  END IF;

  RETURN v_return_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_operation_cascade(
  p_operation_id uuid,
  p_reason text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := COALESCE(auth.uid(), p_user_id);
  v_child uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'cancel_operation_cascade: no authenticated user';
  END IF;

  FOR v_child IN
    SELECT id FROM public.operations
     WHERE parent_operation_id = p_operation_id
       AND user_id = v_user
       AND status = 'active'
  LOOP
    PERFORM public.cancel_operation(v_child, p_reason, v_user);
  END LOOP;

  RETURN public.cancel_operation(p_operation_id, p_reason, v_user);
END;
$function$;

REVOKE ALL ON FUNCTION public.create_sale_return(uuid, jsonb, numeric, timestamptz, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_operation_cascade(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_sale_return(uuid, jsonb, numeric, timestamptz, text, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_operation_cascade(uuid, text, uuid) TO authenticated, service_role;