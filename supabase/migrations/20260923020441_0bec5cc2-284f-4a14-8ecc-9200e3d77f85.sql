ALTER TYPE public.beneficiary_kind ADD VALUE IF NOT EXISTS 'customer';

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sale_price numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS purchase_price numeric NOT NULL DEFAULT 0;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_sale_price_nonneg,
  DROP CONSTRAINT IF EXISTS products_purchase_price_nonneg;

ALTER TABLE public.products
  ADD CONSTRAINT products_sale_price_nonneg CHECK (sale_price >= 0),
  ADD CONSTRAINT products_purchase_price_nonneg CHECK (purchase_price >= 0);