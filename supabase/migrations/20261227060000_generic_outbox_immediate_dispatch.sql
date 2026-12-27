-- Immediate dispatch for generic (non-Modrator) outbox events via pg_net.
--
-- Mirrors `dispatch_modrator_outbox_event` exactly (same Vault reads, same
-- warning-only failure behavior, never fails the writing transaction),
-- but targets `/api/public/integrations/v1/dispatch?app=<slug>` and skips
-- Modrator rows, which keep their existing immediate-dispatch trigger.
-- No pg_cron dependency.

CREATE OR REPLACE FUNCTION public.dispatch_integration_outbox_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_app_url text;
  v_dispatch_secret text;
BEGIN
  IF NEW.app_slug = 'modrator' OR NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  SELECT max(decrypted_secret) FILTER (WHERE name = 'DAFTER_APP_URL'),
         max(decrypted_secret) FILTER (WHERE name = 'SYSTEM_DISPATCH_SECRET')
  INTO v_app_url, v_dispatch_secret
  FROM vault.decrypted_secrets
  WHERE name IN ('DAFTER_APP_URL', 'SYSTEM_DISPATCH_SECRET');

  IF v_app_url IS NULL OR btrim(v_app_url) = ''
     OR v_dispatch_secret IS NULL OR btrim(v_dispatch_secret) = '' THEN
    RAISE WARNING 'Generic immediate dispatch is not configured; event remains pending';
    RETURN NEW;
  END IF;

  IF v_app_url !~ '^https://' THEN
    RAISE WARNING 'Generic immediate dispatch requires an HTTPS Dafter app URL; event remains pending';
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url := rtrim(v_app_url, '/') || '/api/public/integrations/v1/dispatch?app=' || NEW.app_slug,
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-system-cron-key', v_dispatch_secret
      ),
      body := jsonb_build_object('event_id', NEW.id, 'app_slug', NEW.app_slug),
      timeout_milliseconds := 5000
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Generic immediate dispatch failed for app %: %', NEW.app_slug, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_integration_outbox_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_integration_outbox_event() TO service_role;

DROP TRIGGER IF EXISTS integration_outbox_dispatch_generic_immediate ON public.integration_outbox_events;
CREATE TRIGGER integration_outbox_dispatch_generic_immediate
  AFTER INSERT ON public.integration_outbox_events
  FOR EACH ROW
  EXECUTE FUNCTION public.dispatch_integration_outbox_event();
