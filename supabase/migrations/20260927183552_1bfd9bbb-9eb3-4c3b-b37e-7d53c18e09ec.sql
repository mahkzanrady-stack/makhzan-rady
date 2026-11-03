ALTER TABLE public.order_returns ADD COLUMN IF NOT EXISTS voided_at timestamptz, ADD COLUMN IF NOT EXISTS voided_by uuid, ADD COLUMN IF NOT EXISTS void_reason text;

CREATE OR REPLACE VIEW public.order_item_progress WITH (security_invoker = true) AS
 SELECT id AS order_item_id, order_id, user_id, product_id, quantity, unit_price, unit_cost, total_price,
    COALESCE((SELECT sum(r.quantity) FROM agent_receipt_items r WHERE r.order_item_id = oi.id), 0::numeric) AS received_qty,
    COALESCE((SELECT sum(d.quantity) FROM order_delivery_items d WHERE d.order_item_id = oi.id), 0::numeric) AS delivered_qty,
    COALESCE((SELECT sum(ri.quantity) FROM order_return_items ri JOIN order_returns rr ON rr.id = ri.return_id
              WHERE ri.order_item_id = oi.id AND rr.source = 'custody'::return_source AND rr.voided_at IS NULL), 0::numeric) AS returned_custody_qty,
    COALESCE((SELECT sum(ri.quantity) FROM order_return_items ri JOIN order_returns rr ON rr.id = ri.return_id
              WHERE ri.order_item_id = oi.id AND rr.source = 'delivered'::return_source AND rr.voided_at IS NULL), 0::numeric) AS returned_delivered_qty
   FROM order_items oi;

-- physical custody per agent/order/product, from stock movements (authoritative)
CREATE OR REPLACE VIEW public.agent_custody_by_order WITH (security_invoker = true) AS
 SELECT e.user_id, e.agent_id, e.order_id, e.product_id, sum(e.quantity_delta) AS qty,
        sum(e.quantity_delta) * COALESCE((SELECT max(oi.unit_price) FROM order_items oi WHERE oi.order_id = e.order_id AND oi.product_id = e.product_id), 0) AS value
   FROM inventory_effects e
  WHERE e.location = 'agent_custody' AND e.agent_id IS NOT NULL AND e.order_id IS NOT NULL
  GROUP BY e.user_id, e.agent_id, e.order_id, e.product_id
 HAVING sum(e.quantity_delta) <> 0;
GRANT SELECT ON public.agent_custody_by_order TO authenticated;
GRANT SELECT ON public.agent_custody_by_order TO service_role;

CREATE OR REPLACE FUNCTION public.guard_dafter_operations()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.source = 'dafter' AND NEW.status IS DISTINCT FROM OLD.status
     AND COALESCE(current_setting('dafter.internal', true),'') <> 'on' THEN
    RAISE EXCEPTION 'هذه العملية ناتجة من دفتر ولا تُلغى من هنا — استخدم المرتجع من صفحة المرتجعات';
  END IF;
  RETURN NEW;
END $function$;

-- void a wrongly recorded return: compensating ledger + stock, no deletes
CREATE OR REPLACE FUNCTION public.dafter_void_return_internal(p_return_id uuid, p_reason text, p_user uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE rt public.order_returns%ROWTYPE; l public.agent_ledger%ROWTYPE; e public.inventory_effects%ROWTYPE; v_now timestamptz := now();
BEGIN
  IF COALESCE(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'سبب الإلغاء مطلوب'; END IF;
  SELECT * INTO rt FROM public.order_returns WHERE id = p_return_id AND user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المرتجع غير موجود'; END IF;
  IF rt.voided_at IS NOT NULL THEN RETURN; END IF;
  PERFORM 1 FROM public.orders WHERE id = rt.order_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.agent_ledger x JOIN public.agent_closing_entries ce ON ce.ledger_entry_id = x.id WHERE x.return_id = rt.id) THEN
    RAISE EXCEPTION 'قيود المرتجع داخلة في تقفيل معتمد — اعكس التقفيل أولًا'; END IF;
  FOR l IN SELECT * FROM public.agent_ledger WHERE return_id = rt.id AND reversal_of IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.agent_ledger z WHERE z.reversal_of = agent_ledger.id) LOOP
    INSERT INTO public.agent_ledger (user_id, agent_id, entry_type, amount, order_id, description, occurred_at, reversal_of)
    VALUES (l.user_id, l.agent_id, l.entry_type, -l.amount, l.order_id, 'إلغاء مرتجع خاطئ #'||rt.return_no||': '||p_reason, v_now, l.id);
  END LOOP;
  FOR e IN SELECT * FROM public.inventory_effects WHERE source_type = 'return' AND source_id = rt.id LOOP
    INSERT INTO public.inventory_effects (user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at, location, agent_id, order_id, source_type, source_id)
    VALUES (e.user_id, e.product_id, -e.quantity_delta, CASE WHEN e.quantity_delta > 0 THEN 'out'::inventory_direction ELSE 'in'::inventory_direction END,
            e.unit_cost, e.total_cost, v_now, e.location, e.agent_id, e.order_id, 'return', rt.id);
  END LOOP;
  IF rt.operation_id IS NOT NULL THEN
    PERFORM set_config('dafter.internal', 'on', true);
    UPDATE public.operations SET status = 'cancelled', notes = COALESCE(notes,'') || ' — ملغاة: ' || p_reason WHERE id = rt.operation_id;
    PERFORM set_config('dafter.internal', 'off', true);
  END IF;
  UPDATE public.order_returns SET voided_at = v_now, voided_by = p_user, void_reason = p_reason WHERE id = rt.id;
  PERFORM public.dafter_refresh_order(rt.order_id);
  PERFORM public.dafter_recompute_settlement(rt.order_id);
END $function$;
REVOKE ALL ON FUNCTION public.dafter_void_return_internal(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.dafter_void_return(p_return_id uuid, p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM public.dafter_void_return_internal(p_return_id, p_reason, auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public.dafter_void_return(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dafter_void_return(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.dafter_receive_return(p_return_id uuid, p_idempotency_key text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); rt public.order_returns%ROWTYPE; v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  SELECT * INTO rt FROM public.order_returns WHERE id = p_return_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المرتجع غير موجود'; END IF;
  IF rt.voided_at IS NOT NULL THEN RAISE EXCEPTION 'هذا المرتجع ملغي'; END IF;
  IF rt.receipt_status = 'received' THEN RETURN rt.id; END IF;
  PERFORM 1 FROM public.orders WHERE id = rt.order_id FOR UPDATE;
  UPDATE public.order_returns SET receipt_status = 'received', received_at = v_now, received_by = v_user, receive_idempotency_key = p_idempotency_key WHERE id = rt.id;
  PERFORM public.dafter_post_return_effects(rt.id, v_now);
  PERFORM public.dafter_refresh_order(rt.order_id);
  RETURN rt.id;
END $function$;

CREATE OR REPLACE FUNCTION public.dafter_create_return(p_order_id uuid, p_source return_source, p_items jsonb, p_idempotency_key text, p_receipt_status text, p_return_shipping numeric DEFAULT 0, p_agent_shipping_share numeric DEFAULT 0, p_notes text DEFAULT NULL::text, p_return_value numeric DEFAULT NULL::numeric)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
  IF v_rs < 0 OR v_share < 0 OR v_share > v_rs THEN RAISE EXCEPTION 'قيم شحن المرتجع غير صحيحة (حصة المندوب لا تتجاوز شحن المرتجع)'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'اختار المنتجات المرتجعة'; END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_item->>'quantity')::numeric,0);
    IF v_qty = 0 THEN CONTINUE; END IF;
    IF v_qty < 0 THEN RAISE EXCEPTION 'الكمية لا تكون سالبة'; END IF;
    SELECT * INTO pr FROM public.order_item_progress WHERE order_item_id = (v_item->>'order_item_id')::uuid AND order_id = o.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'سطر لا يتبع الطلب'; END IF;
    -- an existing pending return already defines what is awaiting receipt: receive it, never create a second one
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

CREATE OR REPLACE FUNCTION public.dafter_closing_preview(p_agent_id uuid, p_order_ids uuid[])
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
     WHERE l.agent_id = p_agent_id
       AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
       AND (l.order_id IS NULL OR (l.order_id = ANY(COALESCE(p_order_ids,'{}')) AND o.settlement_status = 'due'))
  ), closed AS (
    SELECT COALESCE(sum(l.amount),0) s FROM public.agent_ledger l
     WHERE l.agent_id = p_agent_id AND EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
  ), pend AS (
    SELECT COALESCE(sum(return_value),0) v, count(*) c FROM public.order_returns
     WHERE agent_id = p_agent_id AND receipt_status = 'pending_receipt' AND voided_at IS NULL
  ), hold AS (
    -- goods still physically with the agent as a pending return: their value is inside the order value being closed,
    -- but it is not money the agent collected, so it is held (not requested now) until the return is received
    SELECT COALESCE(sum(rr.return_value),0) v FROM public.order_returns rr
     WHERE rr.agent_id = p_agent_id AND rr.receipt_status = 'pending_receipt' AND rr.voided_at IS NULL
       AND rr.order_id IN (SELECT order_id FROM inc WHERE et = 'receipt_value')
  ), tot AS (
    SELECT (SELECT s FROM closed) + COALESCE((SELECT sum(amount) FROM inc),0) AS due
  )
  SELECT jsonb_build_object(
    'carried_balance', (SELECT s FROM closed),
    'orders_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='receipt_value'),0),
    'orders_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE et='receipt_shipping'),0),
    'returns_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value'),0),
    'returns_full_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND is_full_return),0),
    'returns_partial_value', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_value' AND NOT COALESCE(is_full_return,false)),0),
    'returns_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_shipping'),0),
    'sender_shipping_total', COALESCE((SELECT sum(amount) FROM inc WHERE et='return_shipping' AND amount < 0),0),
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
    'pending_hold_value', (SELECT v FROM hold),
    'total_due', (SELECT due FROM tot),
    'collectible_due', (SELECT due FROM tot) - (SELECT v FROM hold)
  ) INTO r;
  RETURN r;
END $function$;