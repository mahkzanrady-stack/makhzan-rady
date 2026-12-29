-- Include wholesale/purchase cost in all Kassebni product snapshots.
CREATE OR REPLACE FUNCTION public.enqueue_kassebni_product_snapshot(
  p_product_id uuid,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_payload jsonb;
  v_installation record;
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN
    RETURN;
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RETURN; END IF;
  v_payload := jsonb_build_object(
    'event', p_event_type,
    'product_id', v_product.id,
    'modrator_product_id', v_product.modrator_product_id,
    'name', v_product.name,
    'purchase_price', v_product.purchase_price,
    'image_url', v_product.image_url,
    'occurred_at', statement_timestamp(),
    'variants', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'variant_id', pv.id,
        'modrator_variant_id', pv.modrator_variant_id,
        'name', pv.name,
        'purchase_price', pv.purchase_price,
        'is_active', pv.is_active
      ) ORDER BY pv.created_at, pv.id)
      FROM public.product_variants pv
      WHERE pv.product_id = v_product.id
    ), '[]'::jsonb)
  );
  FOR v_installation IN
    SELECT i.installation_id, i.environment, i.user_id, a.slug
    FROM public.integration_installations i
    JOIN public.integration_apps a ON a.id = i.app_id
    WHERE i.user_id = v_product.user_id
      AND a.slug = 'kassebni'
      AND a.is_active
      AND i.status = 'active'
      AND i.scopes && ARRAY['inventory:write', 'inventory:read']::text[]
  LOOP
    INSERT INTO public.integration_outbox_events(
      user_id, provider, app_slug, installation_id, environment, event_type,
      aggregate_type, aggregate_id, product_id, idempotency_key, payload
    ) VALUES (
      v_product.user_id, v_installation.slug, v_installation.slug,
      v_installation.installation_id, v_installation.environment, p_event_type,
      'product', v_product.id, v_product.id,
      'kassebni:' || p_event_type || ':' || v_installation.installation_id::text || ':' ||
        v_product.id::text || ':' || clock_timestamp()::text || ':' || md5(v_payload::text),
      v_payload
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END LOOP;
END;
$$;

-- Emit product.updated when either the product or its wholesale cost changes.
CREATE OR REPLACE FUNCTION public.enqueue_kassebni_product_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF split_part(coalesce(current_setting('dafter.integration_origin', true), ''), ':', 1) = 'kassebni' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.name IS NOT DISTINCT FROM NEW.name
     AND OLD.modrator_product_id IS NOT DISTINCT FROM NEW.modrator_product_id
     AND OLD.image_url IS NOT DISTINCT FROM NEW.image_url
     AND OLD.purchase_price IS NOT DISTINCT FROM NEW.purchase_price
     AND OLD.is_active IS NOT DISTINCT FROM NEW.is_active THEN
    RETURN NEW;
  END IF;
  PERFORM public.enqueue_kassebni_product_snapshot(
    NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'product.created' ELSE 'product.updated' END
  );
  RETURN NEW;
END;
$$;
