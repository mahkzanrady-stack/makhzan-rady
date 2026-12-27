-- Order operating costs (Phase 2)
-- Operating costs only: shipping, return_shipping, packaging, courier_fee, other.
-- Purchase cost and ads are NEVER part of operating cost.

CREATE TABLE IF NOT EXISTS public.order_operating_costs (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  expected_total numeric NOT NULL DEFAULT 0 CHECK (expected_total >= 0),
  actual_total numeric NOT NULL DEFAULT 0 CHECK (actual_total >= 0),
  is_confirmed boolean NOT NULL DEFAULT false,
  currency text NOT NULL DEFAULT 'EGP',
  breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  source text NOT NULL DEFAULT 'dafter',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.order_operating_costs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_operating_costs_authenticated_read ON public.order_operating_costs;
CREATE POLICY order_operating_costs_authenticated_read
  ON public.order_operating_costs FOR SELECT TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT ON public.order_operating_costs TO authenticated;
GRANT ALL ON public.order_operating_costs TO service_role;

CREATE OR REPLACE FUNCTION public.upsert_order_operating_cost(
  p_user_id uuid,
  p_order_id uuid,
  p_expected_total numeric,
  p_actual_total numeric,
  p_is_confirmed boolean,
  p_breakdown jsonb,
  p_version integer,
  p_source text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_current_version integer;
  v_modrator_order_id text;
  v_source_slug text;
  v_payload jsonb;
  v_now timestamptz := now();
BEGIN
  IF p_expected_total IS NULL OR p_expected_total < 0
     OR p_actual_total IS NULL OR p_actual_total < 0 THEN
    RAISE EXCEPTION 'operating_cost_negative_total';
  END IF;

  IF p_breakdown IS NOT NULL AND jsonb_typeof(p_breakdown) <> 'object' THEN
    RAISE EXCEPTION 'operating_cost_invalid_breakdown';
  END IF;

  -- Breakdown keys are restricted to the 5 allowed operating-cost keys.
  -- purchase / ads (or any other key) are rejected.
  IF EXISTS (
    SELECT 1
    FROM jsonb_object_keys(coalesce(p_breakdown, '{}'::jsonb)) AS k(key)
    WHERE k.key NOT IN ('shipping', 'return_shipping', 'packaging', 'courier_fee', 'other')
  ) THEN
    RAISE EXCEPTION 'operating_cost_invalid_breakdown_key';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_each(coalesce(p_breakdown, '{}'::jsonb)) AS e(key, value)
    WHERE jsonb_typeof(e.value) <> 'number' OR (e.value #>> '{}')::numeric < 0
  ) THEN
    RAISE EXCEPTION 'operating_cost_negative_breakdown_value';
  END IF;

  SELECT version INTO v_current_version
  FROM public.order_operating_costs
  WHERE order_id = p_order_id AND user_id = p_user_id;

  IF FOUND AND p_version <= v_current_version THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'stale_version');
  END IF;

  INSERT INTO public.order_operating_costs
    (order_id, user_id, expected_total, actual_total, is_confirmed, currency, breakdown, version, source, updated_at)
  VALUES
    (p_order_id, p_user_id, p_expected_total, p_actual_total, coalesce(p_is_confirmed, false),
     'EGP', coalesce(p_breakdown, '{}'::jsonb), p_version, coalesce(p_source, 'dafter'), v_now)
  ON CONFLICT (order_id) DO UPDATE
    SET expected_total = excluded.expected_total,
        actual_total = excluded.actual_total,
        is_confirmed = excluded.is_confirmed,
        breakdown = excluded.breakdown,
        version = excluded.version,
        source = excluded.source,
        updated_at = excluded.updated_at
    WHERE order_operating_costs.user_id = excluded.user_id
      AND excluded.version > order_operating_costs.version;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'stale_version');
  END IF;

  SELECT modrator_order_id INTO v_modrator_order_id
  FROM public.orders
  WHERE id = p_order_id AND user_id = p_user_id;

  v_source_slug := split_part(coalesce(p_source, 'dafter'), ':', 1);

  v_payload := jsonb_build_object(
    'event', 'order.operating_cost_updated',
    'dafter_order_id', p_order_id,
    'modrator_order_id', v_modrator_order_id,
    'expected_total', p_expected_total,
    'actual_total', p_actual_total,
    'total_operating_cost', p_actual_total,
    'is_confirmed', coalesce(p_is_confirmed, false),
    'currency', 'EGP',
    'version', p_version,
    'breakdown', coalesce(p_breakdown, '{}'::jsonb),
    'occurred_at', v_now::text
  );

  -- Fan out to every active installation subscribed to orders:read/orders:write,
  -- except the app that produced this event (echo guard).
  INSERT INTO public.integration_outbox_events
    (user_id, provider, app_slug, installation_id, environment, event_type, aggregate_type, aggregate_id, idempotency_key, payload)
  SELECT
    i.user_id,
    a.slug,
    a.slug,
    i.installation_id,
    i.environment,
    'order.operating_cost_updated',
    'order',
    p_order_id,
    'order.operating_cost_updated:' || i.installation_id::text || ':' || p_order_id::text || ':' || p_version::text,
    v_payload
  FROM public.integration_installations AS i
  JOIN public.integration_apps AS a ON a.id = i.app_id
  WHERE i.user_id = p_user_id
    AND i.status = 'active'
    AND a.is_active
    AND a.slug <> v_source_slug
    AND (i.scopes && ARRAY['orders:read', 'orders:write']::text[])
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN jsonb_build_object('updated', true);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_order_operating_cost(uuid, uuid, numeric, numeric, boolean, jsonb, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_order_operating_cost(uuid, uuid, numeric, numeric, boolean, jsonb, integer, text) TO service_role;
