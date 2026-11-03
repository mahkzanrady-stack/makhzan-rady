CREATE OR REPLACE FUNCTION public.dafter_closing_preview(p_agent_id uuid, p_order_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); r jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  PERFORM 1 FROM public.agents WHERE id = p_agent_id AND user_id = v_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'المندوب/الشركة غير صحيح'; END IF;
  WITH inc AS (
    SELECT l.*, o.status AS order_status FROM public.agent_ledger l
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
    'returns_full_value', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='return_value' AND order_status='returned_full'),0),
    'returns_partial_value', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='return_value' AND order_status IS DISTINCT FROM 'returned_full'),0),
    'returns_shipping', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='return_shipping'),0),
    'adjustments_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type IN ('discount','penalty','adjustment')),0),
    'discounts_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='discount'),0),
    'penalties_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='penalty'),0),
    'manual_adjustments_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='adjustment'),0),
    'payments_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type IN ('payment_in','payment_out')),0),
    'payments_in_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='payment_in'),0),
    'payments_out_total', COALESCE((SELECT sum(amount) FROM inc WHERE entry_type='payment_out'),0),
    'entries_count', (SELECT count(*) FROM inc),
    'total_due', (SELECT s FROM closed) + COALESCE((SELECT sum(amount) FROM inc),0)
  ) INTO r;
  RETURN r;
END $$;