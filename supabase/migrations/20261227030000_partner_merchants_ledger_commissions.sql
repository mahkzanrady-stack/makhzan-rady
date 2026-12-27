-- Partner merchants (Kassebni traders), merchant inventory ledger,
-- balance mirror and commissions mirror (Phase 3)
-- Kassebni is the source of truth for balances/commissions; Dafter mirrors them read-only.
-- product_stock_value remains the single inventory-value source and is NOT touched here.

-- 3.1 integration_merchants
CREATE TABLE IF NOT EXISTS public.integration_merchants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  app_slug text NOT NULL REFERENCES public.integration_apps(slug),
  installation_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('live', 'trial')),
  trader_external_id text NOT NULL,
  code text,
  name text NOT NULL,
  phone text,
  email text,
  status text NOT NULL DEFAULT 'active',
  beneficiary_id uuid REFERENCES public.beneficiaries(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, app_slug, installation_id, environment, trader_external_id)
);

-- 3.2 order_merchant_assignments
CREATE TABLE IF NOT EXISTS public.order_merchant_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.integration_merchants(id),
  app_slug text NOT NULL,
  installation_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('live', 'trial')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, merchant_id)
);

-- 3.3 merchant_inventory_ledger
CREATE TABLE IF NOT EXISTS public.merchant_inventory_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  app_slug text NOT NULL,
  installation_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('live', 'trial')),
  idempotency_key text NOT NULL,
  merchant_id uuid NOT NULL REFERENCES public.integration_merchants(id),
  product_id uuid NOT NULL REFERENCES public.products(id),
  variant_id uuid REFERENCES public.product_variants(id),
  location_code text NOT NULL CHECK (location_code IN ('warehouse', 'agent_custody')),
  event_type text NOT NULL CHECK (event_type IN ('added', 'reserved', 'delivered', 'returned', 'adjusted')),
  delta_qty numeric NOT NULL,
  unit_cost numeric NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  reference_order_id uuid REFERENCES public.orders(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, app_slug, installation_id, idempotency_key)
);

CREATE OR REPLACE VIEW public.merchant_inventory_balances AS
SELECT
  user_id,
  app_slug,
  installation_id,
  environment,
  merchant_id,
  product_id,
  variant_id,
  location_code,
  SUM(delta_qty) AS remaining_qty
FROM public.merchant_inventory_ledger
GROUP BY user_id, app_slug, installation_id, environment, merchant_id, product_id, variant_id, location_code;

-- 3.4 integration_merchant_balances (read-only mirror of Kassebni v_investor_balances)
CREATE TABLE IF NOT EXISTS public.integration_merchant_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  app_slug text NOT NULL,
  installation_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('live', 'trial')),
  merchant_id uuid NOT NULL REFERENCES public.integration_merchants(id),
  available numeric NOT NULL DEFAULT 0,
  reserved numeric NOT NULL DEFAULT 0,
  invested numeric NOT NULL DEFAULT 0,
  free_inventory_value numeric NOT NULL DEFAULT 0,
  realized_profit numeric NOT NULL DEFAULT 0,
  realized_loss numeric NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'EGP',
  as_of timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, app_slug, installation_id, environment, merchant_id)
);

-- 3.5 integration_commissions (read-only mirror of Kassebni platform_fees)
CREATE TABLE IF NOT EXISTS public.integration_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  app_slug text NOT NULL,
  installation_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('live', 'trial')),
  external_fee_id text NOT NULL,
  merchant_id uuid REFERENCES public.integration_merchants(id),
  order_id uuid REFERENCES public.orders(id),
  amount numeric NOT NULL CHECK (amount >= 0),
  status text NOT NULL CHECK (status IN ('accrued', 'reversed')),
  currency text NOT NULL DEFAULT 'EGP',
  occurred_at timestamptz NOT NULL,
  reversed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, app_slug, installation_id, external_fee_id)
);

CREATE OR REPLACE VIEW public.integration_commission_summary AS
SELECT
  user_id,
  app_slug,
  installation_id,
  environment,
  merchant_id,
  COALESCE(SUM(amount) FILTER (WHERE status = 'accrued'), 0) AS accrued_total,
  COALESCE(SUM(amount) FILTER (WHERE status = 'reversed'), 0) AS reversed_total,
  COALESCE(SUM(amount) FILTER (WHERE status = 'accrued'), 0)
    - COALESCE(SUM(amount) FILTER (WHERE status = 'reversed'), 0) AS net_commission,
  COUNT(*) AS entries_count
FROM public.integration_commissions
GROUP BY user_id, app_slug, installation_id, environment, merchant_id;

-- 3.6 RLS: authenticated read scoped to own user; writes via service_role only
ALTER TABLE public.integration_merchants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_merchant_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_inventory_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_merchant_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_commissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS integration_merchants_authenticated_read ON public.integration_merchants;
CREATE POLICY integration_merchants_authenticated_read
  ON public.integration_merchants FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS order_merchant_assignments_authenticated_read ON public.order_merchant_assignments;
CREATE POLICY order_merchant_assignments_authenticated_read
  ON public.order_merchant_assignments FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS merchant_inventory_ledger_authenticated_read ON public.merchant_inventory_ledger;
CREATE POLICY merchant_inventory_ledger_authenticated_read
  ON public.merchant_inventory_ledger FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS integration_merchant_balances_authenticated_read ON public.integration_merchant_balances;
CREATE POLICY integration_merchant_balances_authenticated_read
  ON public.integration_merchant_balances FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS integration_commissions_authenticated_read ON public.integration_commissions;
CREATE POLICY integration_commissions_authenticated_read
  ON public.integration_commissions FOR SELECT TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT ON public.integration_merchants TO authenticated;
GRANT SELECT ON public.order_merchant_assignments TO authenticated;
GRANT SELECT ON public.merchant_inventory_ledger TO authenticated;
GRANT SELECT ON public.integration_merchant_balances TO authenticated;
GRANT SELECT ON public.integration_commissions TO authenticated;
GRANT SELECT ON public.merchant_inventory_balances TO authenticated;
GRANT SELECT ON public.integration_commission_summary TO authenticated;

GRANT ALL ON public.integration_merchants TO service_role;
GRANT ALL ON public.order_merchant_assignments TO service_role;
GRANT ALL ON public.merchant_inventory_ledger TO service_role;
GRANT ALL ON public.integration_merchant_balances TO service_role;
GRANT ALL ON public.integration_commissions TO service_role;
GRANT SELECT ON public.merchant_inventory_balances TO service_role;
GRANT SELECT ON public.integration_commission_summary TO service_role;
