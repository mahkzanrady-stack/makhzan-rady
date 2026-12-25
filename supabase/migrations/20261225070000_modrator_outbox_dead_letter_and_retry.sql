-- Add bounded Modrator outbox retries, dead-letter isolation, and safe FIFO claiming.
ALTER TABLE public.integration_outbox_events
  DROP CONSTRAINT IF EXISTS integration_outbox_events_status_check;
ALTER TABLE public.integration_outbox_events
  ADD CONSTRAINT integration_outbox_events_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'delivered'::text, 'failed'::text, 'dead_letter'::text]));

CREATE OR REPLACE FUNCTION public.claim_modrator_outbox_events(
  p_user_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE(
  id uuid,
  user_id uuid,
  event_type text,
  aggregate_id uuid,
  aggregate_type text,
  idempotency_key text,
  payload jsonb,
  attempts integer,
  status text,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid_modrator_outbox_claim_limit';
  END IF;

  RETURN QUERY
  WITH candidate_pool AS (
    SELECT DISTINCT ON (COALESCE(e.aggregate_id::text, e.id::text)) e.id
    FROM public.integration_outbox_events AS e
    WHERE e.provider = 'modrator'
      AND e.status <> 'dead_letter'
      AND e.attempts < 8
      AND (
        (e.status IN ('pending', 'failed') AND e.next_attempt_at <= statement_timestamp())
        OR (e.status = 'processing' AND e.updated_at < statement_timestamp() - INTERVAL '120 seconds')
      )
      AND (p_user_id IS NULL OR e.user_id IS NULL OR e.user_id = p_user_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.integration_outbox_events AS newer
        WHERE newer.provider = 'modrator'
          AND newer.aggregate_id IS NOT DISTINCT FROM e.aggregate_id
          AND newer.status = 'processing'
          AND newer.updated_at >= statement_timestamp() - INTERVAL '120 seconds'
          AND newer.id <> e.id
      )
    ORDER BY COALESCE(e.aggregate_id::text, e.id::text), e.created_at, e.id
  ),
  locked AS (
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
            e.idempotency_key, e.payload, e.attempts, e.status, e.claim_token;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_modrator_outbox_events(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_modrator_outbox_events(uuid, integer) TO service_role;

DROP TRIGGER IF EXISTS integration_outbox_dispatch_immediate ON public.integration_outbox_events;
CREATE TRIGGER integration_outbox_dispatch_immediate
AFTER INSERT OR UPDATE OF status ON public.integration_outbox_events
FOR EACH ROW
WHEN (NEW.provider = 'modrator' AND NEW.status = 'pending')
EXECUTE FUNCTION public.dispatch_modrator_outbox_event();

CREATE OR REPLACE FUNCTION public.retry_modrator_outbox_events(p_user_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.integration_outbox_events AS e
  SET status = 'pending',
      attempts = 0,
      claim_token = NULL,
      next_attempt_at = statement_timestamp(),
      last_error = NULL,
      updated_at = statement_timestamp()
  WHERE e.provider = 'modrator'
    AND (p_user_id IS NULL OR e.user_id = p_user_id)
    AND (
      e.status IN ('failed', 'dead_letter')
      OR (e.status = 'processing' AND e.updated_at < statement_timestamp() - INTERVAL '120 seconds')
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.retry_modrator_outbox_events(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.retry_modrator_outbox_events(uuid) TO service_role;

CREATE INDEX IF NOT EXISTS integration_outbox_modrator_dead_letter_idx
  ON public.integration_outbox_events (user_id, created_at DESC)
  WHERE provider = 'modrator' AND status = 'dead_letter';

UPDATE public.integration_outbox_events
SET status = 'dead_letter', claim_token = NULL, updated_at = statement_timestamp()
WHERE provider = 'modrator' AND status = 'failed'
  AND last_error = 'no_active_modrator_installation';

UPDATE public.integration_outbox_events
SET status = 'pending', attempts = 0, claim_token = NULL,
    next_attempt_at = statement_timestamp(), last_error = NULL,
    updated_at = statement_timestamp()
WHERE provider = 'modrator'
  AND status IN ('failed', 'processing')
  AND last_error LIKE 'modrator_http_401%';

NOTIFY pgrst, 'reload schema';
