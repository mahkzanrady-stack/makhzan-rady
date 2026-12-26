ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'confirmed';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'review';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'redispatch';
