CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT vault.create_secret(
  encode(gen_random_bytes(32), 'hex'),
  'SYSTEM_DISPATCH_SECRET',
  'Internal authentication for event-triggered Modrator outbox dispatch'
)
WHERE NOT EXISTS (
  SELECT 1 FROM vault.secrets WHERE name = 'SYSTEM_DISPATCH_SECRET'
);

CREATE OR REPLACE FUNCTION public.dispatch_modrator_outbox_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_app_url text;
  v_dispatch_secret text;
  v_request_id bigint;
BEGIN
  IF new.provider <> 'modrator' OR new.status <> 'pending' THEN
    RETURN new;
  END IF;

  SELECT max(decrypted_secret) FILTER (WHERE name = 'DAFTER_APP_URL'),
         max(decrypted_secret) FILTER (WHERE name = 'SYSTEM_DISPATCH_SECRET')
  INTO v_app_url, v_dispatch_secret
  FROM vault.decrypted_secrets
  WHERE name IN ('DAFTER_APP_URL', 'SYSTEM_DISPATCH_SECRET');

  IF v_app_url IS NULL OR btrim(v_app_url) = ''
     OR v_dispatch_secret IS NULL OR btrim(v_dispatch_secret) = '' THEN
    RAISE WARNING 'Modrator immediate dispatch is not configured; event remains pending';
    RETURN new;
  END IF;

  IF v_app_url !~ '^https://' THEN
    RAISE WARNING 'Modrator immediate dispatch requires an HTTPS Dafter app URL; event remains pending';
    RETURN new;
  END IF;

  BEGIN
    SELECT net.http_post(
      url := rtrim(v_app_url, '/') || '/api/public/integrations/modrator/dispatch',
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-system-cron-key', v_dispatch_secret
      ),
      body := jsonb_build_object('event_id', new.id),
      timeout_milliseconds := 5000
    ) INTO v_request_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Modrator immediate dispatch could not be queued; event remains pending';
  END;

  RETURN new;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_modrator_outbox_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_modrator_outbox_event() TO service_role;

DROP TRIGGER IF EXISTS integration_outbox_dispatch_immediate ON public.integration_outbox_events;
CREATE TRIGGER integration_outbox_dispatch_immediate
AFTER INSERT ON public.integration_outbox_events
FOR EACH ROW
EXECUTE FUNCTION public.dispatch_modrator_outbox_event();