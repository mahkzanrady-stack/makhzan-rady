-- Make Modrator catalog dispatch atomic and prevent stale workers from finalizing a reclaimed event.
-- This migration is intentionally not applied to production in this task.

ALTER TABLE public.integration_outbox_events
  ADD COLUMN IF NOT EXISTS claim_token uuid;

CREATE INDEX IF NOT EXISTS integration_outbox_modrator_dispatch_idx
  ON public.integration_outbox_events (next_attempt_at, created_at, id)
  WHERE provider = 'modrator' AND status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS integration_outbox_modrator_processing_lease_idx
  ON public.integration_outbox_events (updated_at, created_at, id)
  WHERE provider = 'modrator' AND status = 'processing';

CREATE OR REPLACE FUNCTION public.add_modrator_zone_governorate_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_governorate_id uuid;
BEGIN
  IF NEW.provider <> 'modrator'
     OR NEW.event_type <> 'delivery_zone.upsert'
     OR NEW.delivery_zone_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT z.governorate_id INTO v_governorate_id
  FROM public.delivery_zones AS z
  WHERE z.id = NEW.delivery_zone_id;

  IF v_governorate_id IS NOT NULL THEN
    NEW.payload := jsonb_set(
      COALESCE(NEW.payload, '{}'::jsonb),
      '{delivery_zone,governorate_id}',
      to_jsonb(v_governorate_id),
      true
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.add_modrator_zone_governorate_id() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS integration_outbox_modrator_zone_governorate_id ON public.integration_outbox_events;
CREATE TRIGGER integration_outbox_modrator_zone_governorate_id
BEFORE INSERT ON public.integration_outbox_events
FOR EACH ROW EXECUTE FUNCTION public.add_modrator_zone_governorate_id();

CREATE OR REPLACE FUNCTION public.claim_modrator_outbox_events(
  p_user_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  event_type text,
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
    RAISE EXCEPTION 'invalid_modrator_outbox_claim_limit';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT e.id
    FROM public.integration_outbox_events AS e
    WHERE e.provider = 'modrator'
      AND (
        (e.status IN ('pending', 'failed') AND e.next_attempt_at <= statement_timestamp())
        OR
        (e.status = 'processing' AND e.updated_at < statement_timestamp() - INTERVAL '15 minutes')
      )
      AND (p_user_id IS NULL OR e.user_id IS NULL OR e.user_id = p_user_id)
    ORDER BY e.created_at, e.id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.integration_outbox_events AS e
  SET status = 'processing',
      attempts = e.attempts + 1,
      updated_at = statement_timestamp(),
      claim_token = gen_random_uuid()
  FROM candidates AS c
  WHERE e.id = c.id
  RETURNING e.id, e.user_id, e.event_type, e.idempotency_key, e.payload,
            e.attempts, e.status, e.claim_token;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_modrator_outbox_events(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_modrator_outbox_events(uuid, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
