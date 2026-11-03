ALTER TYPE public.agent_ledger_type ADD VALUE IF NOT EXISTS 'delivery_net';
ALTER TYPE public.agent_ledger_type ADD VALUE IF NOT EXISTS 'sender_shipping';

ALTER TABLE public.agent_ledger
  ADD COLUMN IF NOT EXISTS gross_amount numeric,
  ADD COLUMN IF NOT EXISTS shipping_amount numeric,
  ADD COLUMN IF NOT EXISTS delivery_id uuid REFERENCES public.order_deliveries(id),
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS superseded_at timestamptz,
  ADD COLUMN IF NOT EXISTS superseded_reason text;

CREATE UNIQUE INDEX IF NOT EXISTS agent_ledger_idem_uniq ON public.agent_ledger (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.agent_closings
  ADD COLUMN IF NOT EXISTS net_operations_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gross_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shipping_total numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sender_shipping_total numeric NOT NULL DEFAULT 0;