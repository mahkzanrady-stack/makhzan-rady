DROP FUNCTION public.claim_modrator_outbox_events(uuid, integer);

CREATE FUNCTION public.claim_modrator_outbox_events(
  p_user_id uuid DEFAULT NULL::uuid,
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
AS $function$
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
  RETURNING e.id, e.user_id, e.event_type, e.aggregate_id, e.aggregate_type,
            e.idempotency_key, e.payload, e.attempts, e.status, e.claim_token;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_modrator_outbox_events(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_modrator_outbox_events(uuid, integer) TO service_role;