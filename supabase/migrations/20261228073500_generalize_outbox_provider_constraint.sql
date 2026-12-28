-- The outbox is shared by all integrations. Do not hard-code Modrator here.
-- Keep only a provider slug format constraint so future apps can be added.

ALTER TABLE public.integration_outbox_events
  DROP CONSTRAINT IF EXISTS integration_outbox_events_provider_check;

ALTER TABLE public.integration_outbox_events
  ADD CONSTRAINT integration_outbox_events_provider_format_check
  CHECK (provider ~ '^[a-z0-9_-]+$');
