ALTER TABLE public.goods_transactions
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS quantity numeric;

ALTER TABLE public.money_transactions
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS goods_transactions_product_id_idx ON public.goods_transactions(product_id);
CREATE INDEX IF NOT EXISTS money_transactions_product_id_idx ON public.money_transactions(product_id);