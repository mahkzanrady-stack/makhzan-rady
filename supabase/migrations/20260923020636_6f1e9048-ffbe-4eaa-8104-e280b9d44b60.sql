-- =========================================================
-- Unified Operation Engine
-- =========================================================

DO $$ BEGIN
  CREATE TYPE public.operation_type AS ENUM (
    'sale','purchase','sale_return','purchase_return',
    'customer_payment','supplier_payment','expense','other_income',
    'stock_adjustment','damage','opening_balance'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.operation_status AS ENUM ('active','cancelled','reversal');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.inventory_direction AS ENUM ('in','out','adjustment');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.party_effect_kind AS ENUM ('customer_receivable','supplier_payable');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.operation_audit_action AS ENUM ('created','updated','cancelled','reversed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------- operations ----------------
CREATE TABLE IF NOT EXISTS public.operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type public.operation_type NOT NULL,
  status public.operation_status NOT NULL DEFAULT 'active',
  context public.tx_context NOT NULL DEFAULT 'business',
  beneficiary_id uuid REFERENCES public.beneficiaries(id),
  parent_operation_id uuid REFERENCES public.operations(id),
  reversal_of_operation_id uuid REFERENCES public.operations(id),
  total_amount numeric NOT NULL DEFAULT 0,
  paid_amount numeric NOT NULL DEFAULT 0,
  remaining_amount numeric GENERATED ALWAYS AS (total_amount - paid_amount) STORED,
  cost_amount numeric NOT NULL DEFAULT 0,
  reference text,
  notes text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operations_total_nonneg CHECK (total_amount >= 0),
  CONSTRAINT operations_paid_nonneg CHECK (paid_amount >= 0),
  CONSTRAINT operations_cost_nonneg CHECK (cost_amount >= 0),
  CONSTRAINT operations_paid_lte_total CHECK (paid_amount <= total_amount)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.operations TO authenticated;
GRANT ALL ON public.operations TO service_role;
ALTER TABLE public.operations ENABLE ROW LEVEL SECURITY;

-- ---------------- operation_items ----------------
CREATE TABLE IF NOT EXISTS public.operation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity numeric NOT NULL,
  unit_price numeric NOT NULL DEFAULT 0,
  unit_cost numeric NOT NULL DEFAULT 0,
  total_price numeric NOT NULL DEFAULT 0,
  total_cost numeric NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operation_items_qty_nonzero CHECK (quantity <> 0),
  CONSTRAINT operation_items_unit_price_nonneg CHECK (unit_price >= 0),
  CONSTRAINT operation_items_unit_cost_nonneg CHECK (unit_cost >= 0),
  CONSTRAINT operation_items_total_price_nonneg CHECK (total_price >= 0),
  CONSTRAINT operation_items_total_cost_nonneg CHECK (total_cost >= 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.operation_items TO authenticated;
GRANT ALL ON public.operation_items TO service_role;
ALTER TABLE public.operation_items ENABLE ROW LEVEL SECURITY;

-- ---------------- inventory_effects ----------------
CREATE TABLE IF NOT EXISTS public.inventory_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  operation_item_id uuid REFERENCES public.operation_items(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity_delta numeric NOT NULL,
  direction public.inventory_direction NOT NULL,
  unit_cost numeric NOT NULL DEFAULT 0,
  total_cost numeric NOT NULL DEFAULT 0,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_effects_delta_nonzero CHECK (quantity_delta <> 0),
  CONSTRAINT inventory_effects_direction_sign CHECK (
    (direction = 'in' AND quantity_delta > 0)
    OR (direction = 'out' AND quantity_delta < 0)
    OR direction = 'adjustment'
  )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_effects TO authenticated;
GRANT ALL ON public.inventory_effects TO service_role;
ALTER TABLE public.inventory_effects ENABLE ROW LEVEL SECURITY;

-- ---------------- cash_effects ----------------
CREATE TABLE IF NOT EXISTS public.cash_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount_delta numeric NOT NULL,
  context public.tx_context NOT NULL DEFAULT 'business',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cash_effects_delta_nonzero CHECK (amount_delta <> 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cash_effects TO authenticated;
GRANT ALL ON public.cash_effects TO service_role;
ALTER TABLE public.cash_effects ENABLE ROW LEVEL SECURITY;

-- ---------------- party_effects ----------------
CREATE TABLE IF NOT EXISTS public.party_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  beneficiary_id uuid NOT NULL REFERENCES public.beneficiaries(id),
  kind public.party_effect_kind NOT NULL,
  amount_delta numeric NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT party_effects_delta_nonzero CHECK (amount_delta <> 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.party_effects TO authenticated;
GRANT ALL ON public.party_effects TO service_role;
ALTER TABLE public.party_effects ENABLE ROW LEVEL SECURITY;

-- ---------------- audit log ----------------
CREATE TABLE IF NOT EXISTS public.operation_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action public.operation_audit_action NOT NULL,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.operation_audit_log TO authenticated;
GRANT ALL ON public.operation_audit_log TO service_role;
ALTER TABLE public.operation_audit_log ENABLE ROW LEVEL SECURITY;

-- ---------------- indexes ----------------
CREATE INDEX IF NOT EXISTS idx_operations_user_occurred ON public.operations(user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_operations_beneficiary ON public.operations(beneficiary_id);
CREATE INDEX IF NOT EXISTS idx_operations_parent ON public.operations(parent_operation_id);
CREATE INDEX IF NOT EXISTS idx_operation_items_operation ON public.operation_items(operation_id);
CREATE INDEX IF NOT EXISTS idx_operation_items_product ON public.operation_items(product_id);
CREATE INDEX IF NOT EXISTS idx_inventory_effects_user_product ON public.inventory_effects(user_id, product_id);
CREATE INDEX IF NOT EXISTS idx_cash_effects_user ON public.cash_effects(user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_party_effects_user_party ON public.party_effects(user_id, beneficiary_id);
CREATE INDEX IF NOT EXISTS idx_operation_audit_operation ON public.operation_audit_log(operation_id);

-- ---------------- RLS policies ----------------
DROP POLICY IF EXISTS "operations_own" ON public.operations;
CREATE POLICY "operations_own" ON public.operations FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "operation_items_own" ON public.operation_items;
CREATE POLICY "operation_items_own" ON public.operation_items FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "inventory_effects_own" ON public.inventory_effects;
CREATE POLICY "inventory_effects_own" ON public.inventory_effects FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "cash_effects_own" ON public.cash_effects;
CREATE POLICY "cash_effects_own" ON public.cash_effects FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "party_effects_own" ON public.party_effects;
CREATE POLICY "party_effects_own" ON public.party_effects FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "operation_audit_read_own" ON public.operation_audit_log;
CREATE POLICY "operation_audit_read_own" ON public.operation_audit_log FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- ---------------- updated_at triggers ----------------
DROP TRIGGER IF EXISTS operations_touch ON public.operations;
CREATE TRIGGER operations_touch BEFORE UPDATE ON public.operations
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------- structural validation trigger ----------------
CREATE OR REPLACE FUNCTION public.validate_operation_effects()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_type public.operation_type;
BEGIN
  SELECT type INTO v_type FROM public.operations WHERE id = NEW.operation_id;
  IF v_type IN ('customer_payment','supplier_payment','expense','other_income') THEN
    RAISE EXCEPTION 'operation type % cannot produce inventory effects', v_type;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS inventory_effects_validate ON public.inventory_effects;
CREATE TRIGGER inventory_effects_validate BEFORE INSERT ON public.inventory_effects
  FOR EACH ROW EXECUTE FUNCTION public.validate_operation_effects();

-- =========================================================
-- create_operation : atomic engine entry point
-- =========================================================
CREATE OR REPLACE FUNCTION public.create_operation(
  p_type public.operation_type,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_paid_amount numeric DEFAULT 0,
  p_total_amount numeric DEFAULT NULL,
  p_beneficiary_id uuid DEFAULT NULL,
  p_parent_operation_id uuid DEFAULT NULL,
  p_context public.tx_context DEFAULT 'business',
  p_occurred_at timestamptz DEFAULT now(),
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := COALESCE(auth.uid(), p_user_id);
  v_op_id uuid;
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_qty numeric;
  v_unit_price numeric;
  v_unit_cost numeric;
  v_total_price numeric := 0;
  v_total_cost numeric := 0;
  v_total numeric;
  v_paid numeric := COALESCE(p_paid_amount, 0);
  v_remaining numeric;
  v_item_count int := 0;
  v_cash numeric := 0;
  v_party_kind public.party_effect_kind;
  v_party_delta numeric := 0;
  v_item_id uuid;
  v_delta numeric;
  v_direction public.inventory_direction;
  v_requires_items boolean;
  v_forbids_items boolean;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'create_operation: no authenticated user';
  END IF;
  IF p_type IS NULL THEN
    RAISE EXCEPTION 'create_operation: operation type is required';
  END IF;
  IF v_paid < 0 THEN
    RAISE EXCEPTION 'create_operation: paid amount cannot be negative';
  END IF;

  v_requires_items := p_type IN ('sale','purchase','sale_return','purchase_return','stock_adjustment','damage');
  v_forbids_items  := p_type IN ('customer_payment','supplier_payment','expense','other_income');

  p_items := COALESCE(p_items, '[]'::jsonb);
  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'create_operation: items must be a json array';
  END IF;
  v_item_count := jsonb_array_length(p_items);

  IF v_requires_items AND v_item_count = 0 THEN
    RAISE EXCEPTION 'create_operation: operation type % requires at least one item', p_type;
  END IF;
  IF v_forbids_items AND v_item_count > 0 THEN
    RAISE EXCEPTION 'create_operation: operation type % cannot contain items', p_type;
  END IF;

  IF p_beneficiary_id IS NOT NULL THEN
    PERFORM 1 FROM public.beneficiaries b WHERE b.id = p_beneficiary_id AND b.user_id = v_user;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'create_operation: invalid beneficiary';
    END IF;
  END IF;

  IF p_type IN ('customer_payment','supplier_payment') AND p_beneficiary_id IS NULL THEN
    RAISE EXCEPTION 'create_operation: % requires a party', p_type;
  END IF;

  IF p_parent_operation_id IS NOT NULL THEN
    PERFORM 1 FROM public.operations o WHERE o.id = p_parent_operation_id AND o.user_id = v_user;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'create_operation: invalid parent operation';
    END IF;
  END IF;

  -- pre-compute item totals
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products
     WHERE id = (v_item->>'product_id')::uuid AND user_id = v_user;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'create_operation: invalid product %', v_item->>'product_id';
    END IF;

    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    IF v_qty = 0 THEN
      RAISE EXCEPTION 'create_operation: quantity cannot be zero';
    END IF;
    IF v_qty < 0 AND p_type <> 'stock_adjustment' THEN
      RAISE EXCEPTION 'create_operation: quantity cannot be negative for %', p_type;
    END IF;

    v_unit_price := COALESCE((v_item->>'unit_price')::numeric, v_product.sale_price);
    v_unit_cost  := COALESCE((v_item->>'unit_cost')::numeric, v_product.purchase_price);
    IF v_unit_price < 0 OR v_unit_cost < 0 THEN
      RAISE EXCEPTION 'create_operation: prices cannot be negative';
    END IF;

    v_total_price := v_total_price + (abs(v_qty) * v_unit_price);
    v_total_cost  := v_total_cost  + (abs(v_qty) * v_unit_cost);
  END LOOP;

  IF v_requires_items THEN
    v_total := COALESCE(p_total_amount, v_total_price);
  ELSE
    v_total := COALESCE(p_total_amount, v_paid);
  END IF;

  IF v_total < 0 THEN
    RAISE EXCEPTION 'create_operation: total amount cannot be negative';
  END IF;
  IF v_paid > v_total THEN
    RAISE EXCEPTION 'create_operation: paid amount (%) cannot exceed total amount (%)', v_paid, v_total;
  END IF;
  v_remaining := v_total - v_paid;

  IF v_remaining > 0 AND p_type IN ('sale','purchase') AND p_beneficiary_id IS NULL THEN
    RAISE EXCEPTION 'create_operation: a party is required when an amount stays outstanding';
  END IF;

  -- operation header
  INSERT INTO public.operations (
    user_id, type, status, context, beneficiary_id, parent_operation_id,
    total_amount, paid_amount, cost_amount, reference, notes, occurred_at
  ) VALUES (
    v_user, p_type, 'active', p_context, p_beneficiary_id, p_parent_operation_id,
    v_total, v_paid, v_total_cost, p_reference, p_notes, COALESCE(p_occurred_at, now())
  ) RETURNING id INTO v_op_id;

  -- items + inventory effects
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    v_unit_price := COALESCE((v_item->>'unit_price')::numeric, v_product.sale_price);
    v_unit_cost  := COALESCE((v_item->>'unit_cost')::numeric, v_product.purchase_price);

    INSERT INTO public.operation_items (
      operation_id, user_id, product_id, quantity, unit_price, unit_cost,
      total_price, total_cost, notes
    ) VALUES (
      v_op_id, v_user, v_product.id, v_qty, v_unit_price, v_unit_cost,
      abs(v_qty) * v_unit_price, abs(v_qty) * v_unit_cost, v_item->>'notes'
    ) RETURNING id INTO v_item_id;

    v_delta := CASE p_type
      WHEN 'sale' THEN -abs(v_qty)
      WHEN 'damage' THEN -abs(v_qty)
      WHEN 'purchase_return' THEN -abs(v_qty)
      WHEN 'purchase' THEN abs(v_qty)
      WHEN 'sale_return' THEN abs(v_qty)
      WHEN 'opening_balance' THEN abs(v_qty)
      ELSE v_qty
    END;

    v_direction := CASE
      WHEN p_type = 'stock_adjustment' THEN 'adjustment'::public.inventory_direction
      WHEN v_delta > 0 THEN 'in'::public.inventory_direction
      ELSE 'out'::public.inventory_direction
    END;

    INSERT INTO public.inventory_effects (
      operation_id, operation_item_id, user_id, product_id,
      quantity_delta, direction, unit_cost, total_cost, occurred_at
    ) VALUES (
      v_op_id, v_item_id, v_user, v_product.id,
      v_delta, v_direction, v_unit_cost, abs(v_qty) * v_unit_cost, COALESCE(p_occurred_at, now())
    );
  END LOOP;

  -- cash effect: only money that actually moved
  v_cash := CASE p_type
    WHEN 'sale' THEN v_paid
    WHEN 'sale_return' THEN -v_paid
    WHEN 'purchase' THEN -v_paid
    WHEN 'purchase_return' THEN v_paid
    WHEN 'customer_payment' THEN v_paid
    WHEN 'supplier_payment' THEN -v_paid
    WHEN 'expense' THEN -v_paid
    WHEN 'other_income' THEN v_paid
    ELSE 0
  END;

  IF v_cash <> 0 THEN
    INSERT INTO public.cash_effects (operation_id, user_id, amount_delta, context, occurred_at)
    VALUES (v_op_id, v_user, v_cash, p_context, COALESCE(p_occurred_at, now()));
  END IF;

  -- party effect: outstanding balance only
  IF p_beneficiary_id IS NOT NULL THEN
    CASE p_type
      WHEN 'sale' THEN v_party_kind := 'customer_receivable'; v_party_delta := v_remaining;
      WHEN 'sale_return' THEN v_party_kind := 'customer_receivable'; v_party_delta := -v_remaining;
      WHEN 'customer_payment' THEN v_party_kind := 'customer_receivable'; v_party_delta := -v_paid;
      WHEN 'purchase' THEN v_party_kind := 'supplier_payable'; v_party_delta := v_remaining;
      WHEN 'purchase_return' THEN v_party_kind := 'supplier_payable'; v_party_delta := -v_remaining;
      WHEN 'supplier_payment' THEN v_party_kind := 'supplier_payable'; v_party_delta := -v_paid;
      ELSE v_party_delta := 0;
    END CASE;

    IF v_party_delta <> 0 THEN
      INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
      VALUES (v_op_id, v_user, p_beneficiary_id, v_party_kind, v_party_delta, COALESCE(p_occurred_at, now()));
    END IF;
  END IF;

  INSERT INTO public.operation_audit_log (operation_id, user_id, action, before_data, after_data)
  VALUES (
    v_op_id, v_user, 'created', NULL,
    (SELECT to_jsonb(o) FROM public.operations o WHERE o.id = v_op_id)
  );

  RETURN v_op_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_operation(public.operation_type, jsonb, numeric, numeric, uuid, uuid, public.tx_context, timestamptz, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_operation(public.operation_type, jsonb, numeric, numeric, uuid, uuid, public.tx_context, timestamptz, text, text, uuid) TO authenticated, service_role;

-- =========================================================
-- cancel_operation : atomic reversal, history preserved
-- =========================================================
CREATE OR REPLACE FUNCTION public.cancel_operation(
  p_operation_id uuid,
  p_reason text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := COALESCE(auth.uid(), p_user_id);
  v_op public.operations%ROWTYPE;
  v_before jsonb;
  v_rev_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'cancel_operation: no authenticated user';
  END IF;

  SELECT * INTO v_op FROM public.operations WHERE id = p_operation_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cancel_operation: operation not found';
  END IF;
  IF v_op.status <> 'active' THEN
    RAISE EXCEPTION 'cancel_operation: operation is already %', v_op.status;
  END IF;

  v_before := to_jsonb(v_op);

  INSERT INTO public.operations (
    user_id, type, status, context, beneficiary_id, parent_operation_id,
    reversal_of_operation_id, total_amount, paid_amount, cost_amount,
    reference, notes, occurred_at
  ) VALUES (
    v_op.user_id, v_op.type, 'reversal', v_op.context, v_op.beneficiary_id, v_op.parent_operation_id,
    v_op.id, v_op.total_amount, v_op.paid_amount, v_op.cost_amount,
    v_op.reference, COALESCE(p_reason, 'reversal'), now()
  ) RETURNING id INTO v_rev_id;

  INSERT INTO public.operation_items (operation_id, user_id, product_id, quantity, unit_price, unit_cost, total_price, total_cost, notes)
  SELECT v_rev_id, user_id, product_id, -quantity, unit_price, unit_cost, total_price, total_cost, notes
    FROM public.operation_items WHERE operation_id = v_op.id;

  INSERT INTO public.inventory_effects (operation_id, user_id, product_id, quantity_delta, direction, unit_cost, total_cost, occurred_at)
  SELECT v_rev_id, user_id, product_id, -quantity_delta,
         CASE WHEN direction = 'adjustment' THEN 'adjustment'::public.inventory_direction
              WHEN -quantity_delta > 0 THEN 'in'::public.inventory_direction
              ELSE 'out'::public.inventory_direction END,
         unit_cost, total_cost, now()
    FROM public.inventory_effects WHERE operation_id = v_op.id;

  INSERT INTO public.cash_effects (operation_id, user_id, amount_delta, context, occurred_at)
  SELECT v_rev_id, user_id, -amount_delta, context, now()
    FROM public.cash_effects WHERE operation_id = v_op.id;

  INSERT INTO public.party_effects (operation_id, user_id, beneficiary_id, kind, amount_delta, occurred_at)
  SELECT v_rev_id, user_id, beneficiary_id, kind, -amount_delta, now()
    FROM public.party_effects WHERE operation_id = v_op.id;

  UPDATE public.operations
     SET status = 'cancelled', cancelled_at = now()
   WHERE id = v_op.id;

  INSERT INTO public.operation_audit_log (operation_id, user_id, action, before_data, after_data)
  VALUES (v_op.id, v_user, 'cancelled', v_before,
          (SELECT to_jsonb(o) FROM public.operations o WHERE o.id = v_op.id));

  INSERT INTO public.operation_audit_log (operation_id, user_id, action, before_data, after_data)
  VALUES (v_rev_id, v_user, 'reversed', v_before,
          (SELECT to_jsonb(o) FROM public.operations o WHERE o.id = v_rev_id));

  RETURN v_rev_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_operation(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_operation(uuid, text, uuid) TO authenticated, service_role;