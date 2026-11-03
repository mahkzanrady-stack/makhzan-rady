CREATE OR REPLACE VIEW public.inventory_effect_classified WITH (security_invoker = true) AS
SELECT e.id, e.user_id, e.product_id, e.location, e.agent_id, e.quantity_delta, e.occurred_at,
  CASE
    WHEN e.source_type = 'receipt' THEN 'transfer'
    WHEN e.source_type = 'return' AND e.location = 'warehouse' THEN 'returned'
    WHEN e.source_type = 'return' THEN 'transfer'
    WHEN e.source_type = 'delivery' THEN 'out'
    WHEN o.type IN ('purchase','opening_balance') THEN 'in'
    WHEN o.type = 'sale_return' THEN 'returned'
    WHEN o.type IN ('sale','purchase_return') THEN 'out'
    WHEN o.type = 'damage' THEN 'damaged'
    WHEN o.type = 'stock_adjustment' THEN 'adjustment'
    ELSE 'other'
  END AS category
FROM public.inventory_effects e
LEFT JOIN public.operations o ON o.id = e.operation_id;

CREATE OR REPLACE VIEW public.inventory_product_summary WITH (security_invoker = true) AS
SELECT p.id AS product_id, p.user_id, p.name, p.unit, p.is_active,
  COALESCE(p.opening_stock,0) AS opening_stock,
  COALESCE(p.opening_stock,0) + COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.location='warehouse'),0) AS warehouse_qty,
  COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.location='agent_custody'),0) AS custody_qty,
  COALESCE(p.opening_stock,0) + COALESCE(SUM(c.quantity_delta),0) AS total_qty,
  COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.category='in'),0) AS in_qty,
  -COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.category='out'),0) AS out_qty,
  COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.category='returned'),0) AS returned_qty,
  -COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.category='damaged'),0) AS damaged_qty,
  COALESCE(SUM(c.quantity_delta) FILTER (WHERE c.category='adjustment'),0) AS adjustment_qty,
  (SELECT COALESCE(SUM(g.quantity),0) FROM public.goods_transactions g WHERE g.product_id=p.id AND g.deleted_at IS NULL AND g.direction='in') AS legacy_in_qty,
  (SELECT COALESCE(SUM(g.quantity),0) FROM public.goods_transactions g WHERE g.product_id=p.id AND g.deleted_at IS NULL AND g.direction='out') AS legacy_out_qty
FROM public.products p
LEFT JOIN public.inventory_effect_classified c ON c.product_id = p.id
GROUP BY p.id;

CREATE OR REPLACE VIEW public.inventory_agent_custody WITH (security_invoker = true) AS
SELECT e.agent_id, e.product_id, pr.name AS product_name, pr.unit, SUM(e.quantity_delta) AS qty
FROM public.inventory_effects e
JOIN public.products pr ON pr.id = e.product_id
WHERE e.location = 'agent_custody' AND e.agent_id IS NOT NULL
GROUP BY e.agent_id, e.product_id, pr.name, pr.unit;

GRANT SELECT ON public.inventory_effect_classified, public.inventory_product_summary, public.inventory_agent_custody TO authenticated;
GRANT ALL ON public.inventory_effect_classified, public.inventory_product_summary, public.inventory_agent_custody TO service_role;