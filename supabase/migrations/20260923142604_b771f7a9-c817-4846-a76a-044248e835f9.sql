CREATE OR REPLACE FUNCTION public.create_purchase_return(
  p_parent_operation_id uuid,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_occurred_at timestamp with time zone DEFAULT now(),
  p_reference text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text,
  p_user_id uuid DEFAULT NULL::uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := COALESCE(auth.uid(), p_user_id);
  v_purchase public.operations%ROWTYPE;
  v_item jsonb;
  v_items jsonb := '[]'::jsonb;
  v_pid uuid;
  v_qty numeric;
  v_price numeric;
  v_cost numeric;
  v_bought numeric;
  v_returned numeric;
  v_total numeric := 0;
  v_prev_value numeric := 0;
  v_prev_refund numeric := 0;
  v_refund numeric := 0;
  v_return_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'create_purchase_return: no authenticated user';
  END IF;

  SELECT * INTO v_purchase FROM public.operations
   WHERE id = p_parent_operation_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'create_purchase_return: purchase operation not found';
  END IF;
  IF v_purchase.type <> 'purchase' OR v_purchase.status <> 'active' THEN
    RAISE EXCEPTION 'create_purchase_return: parent operation must be an active purchase';
  END IF;

  p_items := COALESCE(p_items, '[]'::jsonb);
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'create_purchase_return: at least one item is required';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_pid := (v_item->>'product_id')::uuid;
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'create_purchase_return: quantity must be positive';
    END IF;

    SELECT COALESCE(sum(oi.quantity), 0), max(oi.unit_price), max(oi.unit_cost)
      INTO v_bought, v_price, v_cost
      FROM public.operation_items oi
     WHERE oi.operation_id = v_purchase.id AND oi.product_id = v_pid;
    IF v_bought <= 0 THEN
      RAISE EXCEPTION 'create_purchase_return: product % was not part of the purchase', v_pid;
    END IF;

    SELECT COALESCE(sum(oi.quantity), 0) INTO v_returned
      FROM public.operation_items oi
      JOIN public.operations o ON o.id = oi.operation_id
     WHERE o.parent_operation_id = v_purchase.id
       AND o.type = 'purchase_return'
       AND o.status = 'active'
       AND oi.product_id = v_pid;

    IF v_qty > (v_bought - v_returned) THEN
      RAISE EXCEPTION 'create_purchase_return: returned quantity (%) exceeds remaining purchased quantity (%)', v_qty, (v_bought - v_returned);
    END IF;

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
   WHERE o.parent_operation_id = v_purchase.id
     AND o.type = 'purchase_return'
     AND o.status = 'active';

  IF v_total > (v_purchase.total_amount - v_prev_value) THEN
    RAISE EXCEPTION 'create_purchase_return: return value (%) exceeds remaining purchase value (%)', v_total, (v_purchase.total_amount - v_prev_value);
  END IF;

  v_refund := LEAST(GREATEST(v_purchase.paid_amount - v_prev_refund, 0), v_total);

  v_return_id := public.create_operation(
    p_type := 'purchase_return',
    p_items := v_items,
    p_paid_amount := v_refund,
    p_total_amount := v_total,
    p_beneficiary_id := v_purchase.beneficiary_id,
    p_parent_operation_id := v_purchase.id,
    p_context := v_purchase.context,
    p_occurred_at := COALESCE(p_occurred_at, now()),
    p_reference := p_reference,
    p_notes := p_notes,
    p_user_id := v_user
  );

  RETURN v_return_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_purchase_return(uuid, jsonb, timestamp with time zone, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_purchase_return(uuid, jsonb, timestamp with time zone, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_purchase_return(uuid, jsonb, timestamp with time zone, text, text, uuid) TO service_role;