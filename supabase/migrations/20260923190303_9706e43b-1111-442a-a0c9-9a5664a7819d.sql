
CREATE TYPE public.agent_kind AS ENUM ('individual','company');
CREATE TYPE public.order_status AS ENUM ('new','postponed','assigned','received','partially_delivered','delivered','returned_partial','returned_full','cancelled');
CREATE TYPE public.order_settlement_status AS ENUM ('not_due','due','closed');
CREATE TYPE public.inv_location AS ENUM ('warehouse','agent_custody');
CREATE TYPE public.return_source AS ENUM ('custody','delivered');
CREATE TYPE public.agent_payment_direction AS ENUM ('from_agent','to_agent');
CREATE TYPE public.agent_adjustment_kind AS ENUM ('discount','penalty','adjustment');
CREATE TYPE public.agent_ledger_type AS ENUM ('receipt_value','receipt_shipping','return_value','return_shipping','payment_in','payment_out','discount','penalty','adjustment');

-- agents
CREATE TABLE public.agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  name text NOT NULL CHECK (length(trim(name))>0),
  kind public.agent_kind NOT NULL DEFAULT 'individual',
  phone text, notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.agents TO authenticated;
GRANT ALL ON public.agents TO service_role;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own agents" ON public.agents FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE TRIGGER agents_touch BEFORE UPDATE ON public.agents FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE public.delivery_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  name text NOT NULL CHECK (length(trim(name))>0),
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.delivery_zones TO authenticated;
GRANT ALL ON public.delivery_zones TO service_role;
ALTER TABLE public.delivery_zones ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own zones" ON public.delivery_zones FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE TRIGGER zones_touch BEFORE UPDATE ON public.delivery_zones FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE public.shipping_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  zone_id uuid NOT NULL REFERENCES public.delivery_zones(id),
  amount numeric NOT NULL CHECK (amount >= 0),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to > valid_from)
);
CREATE INDEX shipping_rates_lookup ON public.shipping_rates(agent_id, zone_id, valid_from);
GRANT SELECT ON public.shipping_rates TO authenticated;
GRANT ALL ON public.shipping_rates TO service_role;
ALTER TABLE public.shipping_rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own rates read" ON public.shipping_rates FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  product_id uuid NOT NULL REFERENCES public.products(id),
  name text NOT NULL CHECK (length(trim(name))>0),
  sale_price numeric CHECK (sale_price IS NULL OR sale_price >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.product_variants TO authenticated;
GRANT ALL ON public.product_variants TO service_role;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own variants" ON public.product_variants FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- orders
CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  beneficiary_id uuid NOT NULL REFERENCES public.beneficiaries(id),
  zone_id uuid NOT NULL REFERENCES public.delivery_zones(id),
  agent_id uuid REFERENCES public.agents(id),
  status public.order_status NOT NULL DEFAULT 'new',
  settlement_status public.order_settlement_status NOT NULL DEFAULT 'not_due',
  is_postponed boolean NOT NULL DEFAULT false,
  postponed_until date,
  address text, notes text,
  total_amount numeric NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX orders_agent ON public.orders(agent_id, settlement_status);
CREATE INDEX orders_benef ON public.orders(beneficiary_id);
GRANT SELECT ON public.orders TO authenticated;
GRANT ALL ON public.orders TO service_role;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own orders read" ON public.orders FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE TRIGGER orders_touch BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  product_id uuid NOT NULL REFERENCES public.products(id),
  variant_id uuid REFERENCES public.product_variants(id),
  quantity numeric NOT NULL CHECK (quantity > 0),
  unit_price numeric NOT NULL CHECK (unit_price >= 0),
  unit_cost numeric NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  total_price numeric NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_items_order ON public.order_items(order_id);
GRANT SELECT ON public.order_items TO authenticated;
GRANT ALL ON public.order_items TO service_role;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own order items read" ON public.order_items FOR SELECT TO authenticated USING (user_id = auth.uid());

-- receipts
CREATE TABLE public.agent_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  total_value numeric NOT NULL, total_pieces numeric NOT NULL, total_shipping numeric NOT NULL,
  net_due numeric NOT NULL, paid_amount numeric NOT NULL, remaining_amount numeric NOT NULL,
  notes text, idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE public.agent_receipt_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.agent_receipts(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  zone_id uuid NOT NULL REFERENCES public.delivery_zones(id),
  shipping_rate_id uuid NOT NULL REFERENCES public.shipping_rates(id),
  shipping_amount numeric NOT NULL,
  order_value numeric NOT NULL,
  pieces numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id)
);
CREATE TABLE public.agent_receipt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.agent_receipts(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  order_item_id uuid NOT NULL REFERENCES public.order_items(id),
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity numeric NOT NULL CHECK (quantity > 0),
  value numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- deliveries
CREATE TABLE public.order_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  operation_id uuid NOT NULL REFERENCES public.operations(id),
  value numeric NOT NULL,
  notes text, idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE public.order_delivery_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.order_deliveries(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_item_id uuid NOT NULL REFERENCES public.order_items(id),
  quantity numeric NOT NULL CHECK (quantity > 0),
  value numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- returns
CREATE TABLE public.order_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  beneficiary_id uuid NOT NULL REFERENCES public.beneficiaries(id),
  source public.return_source NOT NULL,
  return_value numeric NOT NULL,
  return_shipping numeric NOT NULL DEFAULT 0 CHECK (return_shipping >= 0),
  agent_shipping_share numeric NOT NULL DEFAULT 0 CHECK (agent_shipping_share >= 0),
  operation_id uuid REFERENCES public.operations(id),
  notes text, idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CHECK (agent_shipping_share <= return_shipping)
);
CREATE TABLE public.order_return_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id uuid NOT NULL REFERENCES public.order_returns(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_item_id uuid NOT NULL REFERENCES public.order_items(id),
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity numeric NOT NULL CHECK (quantity > 0),
  unit_price numeric NOT NULL,
  value numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- closings
CREATE TABLE public.agent_closings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_no bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  carried_balance numeric NOT NULL DEFAULT 0,
  orders_value numeric NOT NULL DEFAULT 0,
  orders_shipping numeric NOT NULL DEFAULT 0,
  returns_value numeric NOT NULL DEFAULT 0,
  returns_shipping numeric NOT NULL DEFAULT 0,
  adjustments_total numeric NOT NULL DEFAULT 0,
  payments_total numeric NOT NULL DEFAULT 0,
  total_due numeric NOT NULL,
  settled_amount numeric NOT NULL DEFAULT 0,
  remaining_balance numeric NOT NULL,
  notes text, idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE public.agent_closing_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_id uuid NOT NULL REFERENCES public.agent_closings(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  order_net numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id)
);

-- payments & adjustments
CREATE TABLE public.agent_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  direction public.agent_payment_direction NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  receipt_id uuid REFERENCES public.agent_receipts(id),
  closing_id uuid REFERENCES public.agent_closings(id),
  order_id uuid REFERENCES public.orders(id),
  notes text, idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE public.agent_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  kind public.agent_adjustment_kind NOT NULL,
  amount numeric NOT NULL CHECK (amount <> 0),
  reason text NOT NULL CHECK (length(trim(reason))>0),
  order_id uuid REFERENCES public.orders(id),
  closing_id uuid REFERENCES public.agent_closings(id),
  notes text, idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

-- ledger (source of truth for agent balance). amount > 0 = agent owes us
CREATE TABLE public.agent_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  agent_id uuid NOT NULL REFERENCES public.agents(id),
  entry_type public.agent_ledger_type NOT NULL,
  amount numeric NOT NULL,
  order_id uuid REFERENCES public.orders(id),
  receipt_id uuid REFERENCES public.agent_receipts(id),
  return_id uuid REFERENCES public.order_returns(id),
  payment_id uuid REFERENCES public.agent_payments(id),
  adjustment_id uuid REFERENCES public.agent_adjustments(id),
  closing_id uuid REFERENCES public.agent_closings(id),
  shipping_rate_id uuid REFERENCES public.shipping_rates(id),
  description text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_ledger_agent ON public.agent_ledger(agent_id, occurred_at);
CREATE TABLE public.agent_closing_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_id uuid NOT NULL REFERENCES public.agent_closings(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  ledger_entry_id uuid NOT NULL REFERENCES public.agent_ledger(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ledger_entry_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_receipts','agent_receipt_orders','agent_receipt_items','order_deliveries','order_delivery_items','order_returns','order_return_items','agent_closings','agent_closing_items','agent_payments','agent_adjustments','agent_ledger','agent_closing_entries'] LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "own read" ON public.%I FOR SELECT TO authenticated USING (user_id = auth.uid())', t);
  END LOOP;
END $$;

-- extend effects
ALTER TABLE public.inventory_effects ALTER COLUMN operation_id DROP NOT NULL;
ALTER TABLE public.inventory_effects
  ADD COLUMN location public.inv_location NOT NULL DEFAULT 'warehouse',
  ADD COLUMN agent_id uuid REFERENCES public.agents(id),
  ADD COLUMN order_id uuid REFERENCES public.orders(id),
  ADD COLUMN source_type text,
  ADD COLUMN source_id uuid;
ALTER TABLE public.cash_effects ALTER COLUMN operation_id DROP NOT NULL;
ALTER TABLE public.cash_effects
  ADD COLUMN agent_id uuid REFERENCES public.agents(id),
  ADD COLUMN source_type text,
  ADD COLUMN source_id uuid;
ALTER TABLE public.operations ADD COLUMN source text;

-- progress view per order line (derived from movements, not counters)
CREATE VIEW public.order_item_progress WITH (security_invoker = true) AS
SELECT oi.id AS order_item_id, oi.order_id, oi.user_id, oi.product_id, oi.quantity, oi.unit_price, oi.unit_cost, oi.total_price,
  COALESCE((SELECT sum(r.quantity) FROM public.agent_receipt_items r WHERE r.order_item_id = oi.id),0) AS received_qty,
  COALESCE((SELECT sum(d.quantity) FROM public.order_delivery_items d WHERE d.order_item_id = oi.id),0) AS delivered_qty,
  COALESCE((SELECT sum(ri.quantity) FROM public.order_return_items ri JOIN public.order_returns rr ON rr.id = ri.return_id WHERE ri.order_item_id = oi.id AND rr.source='custody'),0) AS returned_custody_qty,
  COALESCE((SELECT sum(ri.quantity) FROM public.order_return_items ri JOIN public.order_returns rr ON rr.id = ri.return_id WHERE ri.order_item_id = oi.id AND rr.source='delivered'),0) AS returned_delivered_qty
FROM public.order_items oi;
GRANT SELECT ON public.order_item_progress TO authenticated;

-- agent balance view (from ledger only)
CREATE VIEW public.agent_balances WITH (security_invoker = true) AS
SELECT a.id AS agent_id, a.user_id, COALESCE(sum(l.amount),0) AS balance
FROM public.agents a LEFT JOIN public.agent_ledger l ON l.agent_id = a.id
GROUP BY a.id, a.user_id;
GRANT SELECT ON public.agent_balances TO authenticated;

-- protect dafter-generated sales from being cancelled from the generic screen
CREATE OR REPLACE FUNCTION public.guard_dafter_operations()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.source = 'dafter' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'هذه العملية ناتجة من دفتر ولا تُلغى من هنا — استخدم المرتجع من صفحة المرتجعات';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER operations_guard_dafter BEFORE UPDATE ON public.operations FOR EACH ROW EXECUTE FUNCTION public.guard_dafter_operations();
