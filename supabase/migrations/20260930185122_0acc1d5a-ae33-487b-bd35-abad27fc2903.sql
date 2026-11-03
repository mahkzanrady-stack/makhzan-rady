ALTER TYPE public.operation_type ADD VALUE IF NOT EXISTS 'money_in';
ALTER TABLE public.operations ADD COLUMN IF NOT EXISTS category text;