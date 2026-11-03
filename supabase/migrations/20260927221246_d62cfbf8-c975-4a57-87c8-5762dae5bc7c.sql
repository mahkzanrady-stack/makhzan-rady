CREATE OR REPLACE VIEW public.product_stock_value
WITH (security_invoker = true) AS
SELECT s.product_id, s.user_id, s.name, s.warehouse_qty, s.custody_qty, s.total_qty,
  COALESCE(p.purchase_price, 0) AS purchase_price,
  GREATEST(s.total_qty, 0) * COALESCE(p.purchase_price, 0) AS stock_value,
  (s.total_qty < 0) AS is_negative,
  CASE WHEN s.total_qty < 0 THEN s.total_qty * COALESCE(p.purchase_price, 0) ELSE 0 END AS negative_deviation_value
FROM public.inventory_product_summary s
JOIN public.products p ON p.id = s.product_id;
GRANT SELECT ON public.product_stock_value TO authenticated;
GRANT ALL ON public.product_stock_value TO service_role;