-- Multi-Integration Platform core (Phase 1)
-- Dafter is the source of truth for governorates/delivery zones; Modrator is
-- the source of truth for orders/products/variants/customers.

-- 1.1 beneficiaries.modrator_customer_id
ALTER TABLE public.beneficiaries
  ADD COLUMN IF NOT EXISTS modrator_customer_id text;

CREATE UNIQUE INDEX IF NOT EXISTS beneficiaries_modrator_customer_id_uidx
  ON public.beneficiaries (user_id, modrator_customer_id)
  WHERE modrator_customer_id IS NOT NULL;

-- 1.2 integration_apps
CREATE TABLE IF NOT EXISTS public.integration_apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_-]+$'),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  allowed_scopes text[] NOT NULL DEFAULT ARRAY['user:profile']::text[],
  webhook_secret_name text,
  origin_secret_name text,
  signature_header text NOT NULL DEFAULT 'x-dafter-signature',
  default_environment text NOT NULL DEFAULT 'live'
    CHECK (default_environment IN ('live', 'trial')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.integration_apps
  (slug, name, signature_header, webhook_secret_name, origin_secret_name, allowed_scopes)
VALUES
  ('modrator', 'Modrator', 'x-modrator-signature', 'MODRATOR_WEBHOOK_SECRET', 'MODRATOR_APP_ORIGIN',
   ARRAY['user:profile', 'delivery_catalog:read', 'orders:write']::text[]),
  ('kassebni', 'Kassebni', 'x-dafter-signature', 'KASSEBNI_WEBHOOK_SECRET', 'KASSEBNI_APP_ORIGIN',
   ARRAY['user:profile', 'delivery_catalog:read', 'orders:read', 'orders:write', 'inventory:read', 'inventory:write', 'merchants:write', 'balances:write', 'commissions:write']::text[])
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE public.integration_apps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS integration_apps_authenticated_read ON public.integration_apps;
CREATE POLICY integration_apps_authenticated_read
  ON public.integration_apps FOR SELECT TO authenticated
  USING (is_active);

GRANT SELECT ON public.integration_apps TO authenticated;
GRANT ALL ON public.integration_apps TO service_role;

-- 1.3 integration_installations
CREATE TABLE IF NOT EXISTS public.integration_installations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL,
  app_id uuid NOT NULL REFERENCES public.integration_apps(id),
  user_id uuid NOT NULL,
  client_id uuid NOT NULL REFERENCES public.oauth_server_clients(id),
  environment text NOT NULL DEFAULT 'live' CHECK (environment IN ('live', 'trial')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'paused')),
  scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  webhook_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, user_id, environment, installation_id)
);

ALTER TABLE public.integration_installations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS integration_installations_authenticated_read ON public.integration_installations;
CREATE POLICY integration_installations_authenticated_read
  ON public.integration_installations FOR SELECT TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT ON public.integration_installations TO authenticated;
GRANT ALL ON public.integration_installations TO service_role;

-- Backfill existing Modrator installations (environment = 'live')
INSERT INTO public.integration_installations
  (installation_id, app_id, user_id, client_id, environment, status, scopes)
SELECT
  d.installation_id,
  a.id,
  d.user_id,
  d.client_id,
  'live',
  CASE WHEN d.status = 'revoked' THEN 'revoked' ELSE 'active' END,
  ARRAY['user:profile', 'delivery_catalog:read', 'orders:write']::text[]
FROM public.dafter_modrator_installations AS d
JOIN public.integration_apps AS a ON a.slug = 'modrator'
JOIN public.oauth_server_clients AS c ON c.id = d.client_id
ON CONFLICT (app_id, user_id, environment, installation_id) DO NOTHING;

-- 1.4 external_entity_mappings
CREATE TABLE IF NOT EXISTS public.external_entity_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  app_slug text NOT NULL REFERENCES public.integration_apps(slug),
  installation_id uuid NOT NULL,
  entity_type text NOT NULL
    CHECK (entity_type IN ('order', 'product', 'variant', 'customer', 'merchant', 'zone', 'governorate')),
  local_id uuid NOT NULL,
  external_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, app_slug, installation_id, entity_type, external_id),
  UNIQUE (user_id, app_slug, installation_id, entity_type, local_id)
);

ALTER TABLE public.external_entity_mappings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_entity_mappings_authenticated_read ON public.external_entity_mappings;
CREATE POLICY external_entity_mappings_authenticated_read
  ON public.external_entity_mappings FOR SELECT TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT ON public.external_entity_mappings TO authenticated;
GRANT ALL ON public.external_entity_mappings TO service_role;

-- 1.5 inbox / outbox app_slug + environment (+ installation_id on outbox)
ALTER TABLE public.integration_inbox_events
  ADD COLUMN IF NOT EXISTS app_slug text NOT NULL DEFAULT 'modrator',
  ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'live'
    CHECK (environment IN ('live', 'trial'));

ALTER TABLE public.integration_outbox_events
  ADD COLUMN IF NOT EXISTS app_slug text NOT NULL DEFAULT 'modrator',
  ADD COLUMN IF NOT EXISTS installation_id uuid,
  ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'live'
    CHECK (environment IN ('live', 'trial'));

CREATE INDEX IF NOT EXISTS integration_outbox_events_app_claim_idx
  ON public.integration_outbox_events (app_slug, status, next_attempt_at, created_at);

-- 1.6 register_integration_installation
CREATE OR REPLACE FUNCTION public.register_integration_installation(
  p_app_slug text,
  p_installation_id uuid,
  p_user_id uuid,
  p_client_id uuid,
  p_environment text DEFAULT 'live',
  p_scopes text[] DEFAULT ARRAY[]::text[]
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_app_id uuid;
  v_row_id uuid;
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('live', 'trial') THEN
    RETURN false;
  END IF;

  SELECT id INTO v_app_id FROM public.integration_apps WHERE slug = p_app_slug;
  IF v_app_id IS NULL THEN
    RETURN false;
  END IF;

  -- installation_id is owned atomically by (app, user, client, environment).
  IF EXISTS (
    SELECT 1 FROM public.integration_installations
    WHERE installation_id = p_installation_id
      AND (app_id <> v_app_id OR user_id <> p_user_id OR client_id <> p_client_id OR environment <> p_environment)
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.integration_installations
    (installation_id, app_id, user_id, client_id, environment, status, scopes)
  VALUES
    (p_installation_id, v_app_id, p_user_id, p_client_id, p_environment, 'active', coalesce(p_scopes, ARRAY[]::text[]))
  ON CONFLICT (app_id, user_id, environment, installation_id) DO UPDATE
    SET status = 'active',
        scopes = excluded.scopes,
        updated_at = now()
    WHERE integration_installations.client_id = excluded.client_id
  RETURNING id INTO v_row_id;

  RETURN v_row_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.register_integration_installation(text, uuid, uuid, uuid, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_integration_installation(text, uuid, uuid, uuid, text, text[]) TO service_role;

-- 1.7 claim_integration_outbox_events (generic; claim_modrator_outbox_events kept as-is)
CREATE OR REPLACE FUNCTION public.claim_integration_outbox_events(
  p_app_slug text,
  p_user_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE(
  id uuid,
  user_id uuid,
  event_type text,
  aggregate_id uuid,
  aggregate_type text,
  app_slug text,
  installation_id uuid,
  environment text,
  idempotency_key text,
  payload jsonb,
  attempts integer,
  status text,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid_integration_outbox_claim_limit';
  END IF;

  RETURN QUERY
  WITH candidate_pool AS (
    SELECT DISTINCT ON (COALESCE(e.aggregate_id::text, e.id::text)) e.id
    FROM public.integration_outbox_events AS e
    WHERE e.app_slug = p_app_slug
      AND e.status <> 'dead_letter'
      AND e.attempts < 8
      AND ((e.status IN ('pending', 'failed') AND e.next_attempt_at <= statement_timestamp())
           OR (e.status = 'processing' AND e.updated_at < statement_timestamp() - INTERVAL '120 seconds'))
      AND (p_user_id IS NULL OR e.user_id IS NULL OR e.user_id = p_user_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.integration_outbox_events AS newer
        WHERE newer.app_slug = p_app_slug
          AND newer.aggregate_id IS NOT DISTINCT FROM e.aggregate_id
          AND newer.status = 'processing'
          AND newer.updated_at >= statement_timestamp() - INTERVAL '120 seconds'
          AND newer.id <> e.id
      )
    ORDER BY COALESCE(e.aggregate_id::text, e.id::text), e.created_at, e.id
  ), locked AS (
    SELECT e.id
    FROM public.integration_outbox_events AS e
    JOIN candidate_pool AS c ON c.id = e.id
    ORDER BY e.created_at, e.id
    FOR UPDATE OF e SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.integration_outbox_events AS e
  SET status = 'processing',
      attempts = e.attempts + 1,
      updated_at = statement_timestamp(),
      claim_token = gen_random_uuid()
  FROM locked AS l
  WHERE e.id = l.id
  RETURNING e.id, e.user_id, e.event_type, e.aggregate_id, e.aggregate_type,
            e.app_slug, e.installation_id, e.environment,
            e.idempotency_key, e.payload, e.attempts, e.status, e.claim_token;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_integration_outbox_events(text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_integration_outbox_events(text, uuid, integer) TO service_role;

-- 1.8 Echo Guard: accept both 'modrator' and 'modrator:<installation_id>'
CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_event_for_id(p_order_id uuid, p_event_type text DEFAULT 'order.updated'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_customer public.beneficiaries%ROWTYPE;
  v_merchant public.beneficiaries%ROWTYPE;
  v_status text;
  v_mapped_status text;
  v_items jsonb;
  v_collected numeric := 0;
  v_now timestamptz := now();
  v_now_text text;
  v_payload jsonb;
  v_shipping_fee numeric;
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'modrator' THEN
    RETURN;
  END IF;
  IF p_order_id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_order.modrator_order_id IS NULL THEN
    RETURN;
  END IF;
  v_status := CASE
    WHEN v_order.return_state = 'pending_full' THEN 'returned_full'
    WHEN v_order.return_state = 'pending_partial' THEN 'returned_partial'
    ELSE v_order.status::text
  END;
  v_mapped_status := public.map_dafter_status_to_modrator(v_status);
  IF v_mapped_status IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_customer FROM public.beneficiaries WHERE id = v_order.beneficiary_id;
  IF v_order.merchant_id IS NOT NULL THEN
    SELECT * INTO v_merchant FROM public.beneficiaries WHERE id = v_order.merchant_id;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'modrator_product_id', coalesce(nullif(btrim(p.modrator_product_id), ''), p.id::text),
        'modrator_variant_id', pv.modrator_variant_id,
        'dafter_product_id', p.id,
        'dafter_variant_id', oi.variant_id,
        'name', p.name,
        'quantity', oi.quantity,
        'unit_price', oi.unit_price,
        'cost_price', oi.unit_cost,
        'total_price', oi.total_price,
        'notes', oi.notes
      )
      ORDER BY oi.created_at, oi.id
    ),
    '[]'::jsonb
  ) INTO v_items
  FROM public.order_items oi
  JOIN public.products p ON p.id = oi.product_id
  LEFT JOIN public.product_variants pv ON pv.id = oi.variant_id
  WHERE oi.order_id = v_order.id
    AND oi.user_id = v_order.user_id;

  SELECT coalesce(sum(odi.value), 0) INTO v_collected
  FROM public.order_delivery_items odi
  JOIN public.order_deliveries od ON od.id = odi.delivery_id
  WHERE od.order_id = v_order.id;

  v_shipping_fee := CASE
    WHEN coalesce(v_order.shipping_cost_confirmed, false) THEN v_order.shipping_cost
    ELSE NULL
  END;
  v_now_text := v_now::text;
  v_payload := jsonb_build_object(
    'event', p_event_type,
    'event_type', p_event_type,
    'modrator_order_id', v_order.modrator_order_id,
    'status', v_mapped_status,
    'dafter_status', v_status,
    'shipping_fee', v_shipping_fee,
    'shipping_cost_confirmed', coalesce(v_order.shipping_cost_confirmed, false),
    'financials', jsonb_build_object(
      'items_subtotal', v_order.total_amount,
      'shipping_fee', v_shipping_fee,
      'total_cod_amount', v_order.total_amount + coalesce(v_shipping_fee, 0)
    ),
    'customer', jsonb_build_object(
      'name', v_customer.name,
      'phone', v_customer.phone,
      'alternate_phone', v_customer.alternate_phone,
      'city', v_customer.city,
      'landmark', v_customer.landmark,
      'governorate', v_customer.governorate,
      'region', v_customer.region,
      'address', v_order.address
    ),
    'merchant', CASE WHEN v_order.merchant_id IS NOT NULL THEN jsonb_build_object(
      'merchant_id', v_merchant.modrator_merchant_id,
      'name', v_merchant.name,
      'phone', v_merchant.phone
    ) ELSE NULL END,
    'delivery_zone_id', v_order.zone_id,
    'notes', v_order.notes,
    'items', v_items,
    'collected_amount', v_collected,
    'occurred_at', v_now_text
  );

  INSERT INTO public.integration_outbox_events
    (user_id, provider, event_type, aggregate_id, idempotency_key, payload)
  VALUES
    (v_order.user_id, 'modrator', p_event_type, v_order.id,
     p_event_type || ':' || v_order.id::text || ':' || v_now_text || ':' || md5(v_payload::text),
     v_payload)
  ON CONFLICT (idempotency_key) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_status_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'modrator' THEN
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_modrator_order_event_for_id(
    NEW.id,
    CASE
      WHEN (OLD.status IS DISTINCT FROM NEW.status
            OR OLD.return_state IS DISTINCT FROM NEW.return_state)
      THEN 'order.status_changed'
      ELSE 'order.updated'
    END
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_order_item_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'modrator' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM public.enqueue_modrator_order_event_for_id(OLD.order_id, 'order.updated');
    RETURN OLD;
  END IF;
  PERFORM public.enqueue_modrator_order_event_for_id(NEW.order_id, 'order.updated');
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_modrator_beneficiary_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_order_id uuid;
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'modrator' THEN
    RETURN NEW;
  END IF;
  FOR v_order_id IN
    SELECT id
    FROM public.orders
    WHERE beneficiary_id = NEW.id
      AND modrator_order_id IS NOT NULL
  LOOP
    PERFORM public.enqueue_modrator_order_event_for_id(v_order_id, 'order.updated');
  END LOOP;
  RETURN NEW;
END;
$function$;

-- 1.9 Canonical (11-value) order status
CREATE OR REPLACE FUNCTION public.get_order_canonical_status(p_status text, p_return_state text DEFAULT NULL)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    public.map_dafter_status_to_modrator(
      CASE
        WHEN p_return_state = 'pending_full' THEN 'returned_full'
        WHEN p_return_state = 'pending_partial' THEN 'returned_partial'
        ELSE p_status
      END
    ),
    CASE WHEN p_status IN (
      'pending', 'confirmed', 'review', 'deferred', 'shipped', 'delivered',
      'partially_delivered', 'partially_returned', 'returned', 'cancelled', 'redispatch'
    ) THEN p_status END
  );
$$;

REVOKE ALL ON FUNCTION public.get_order_canonical_status(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_order_canonical_status(text, text) TO service_role;
