-- Remove Dafter OAuth, Public API, API-key, and webhook database objects.
-- This intentionally purges data held in these feature-specific tables.

-- Remove server-side functions and trigger helpers belonging to the removed APIs.
DROP FUNCTION IF EXISTS public.cleanup_expired_oauth_tokens() CASCADE;
DROP FUNCTION IF EXISTS public.ensure_api_workspace(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_claim_webhook_deliveries(integer) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_create_order(uuid, uuid, uuid, text, text, jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_create_webhook(uuid, uuid, uuid, text, text, text[], text) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_enqueue_order_event() CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_expand_outbox(integer) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_finish_webhook_delivery(uuid, integer, integer, boolean, integer, integer, text, jsonb, integer) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_retry_webhook_delivery(uuid, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_api_take_rate_limit(uuid, uuid, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_inbound_create_order(uuid, text, jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.dafter_inbound_cancel_order(uuid, text) CASCADE;
DROP FUNCTION IF EXISTS public.get_oauth_encryption_key() CASCADE;
DROP FUNCTION IF EXISTS public.initialize_oauth_encryption_key_vault() CASCADE;
DROP FUNCTION IF EXISTS public.oauth_encryption_key_vault_ready() CASCADE;

-- Remove feature-specific data stores, child tables before workspace roots.
DROP TABLE IF EXISTS public.oauth_audit_events CASCADE;
DROP TABLE IF EXISTS public.oauth_server_tokens CASCADE;
DROP TABLE IF EXISTS public.oauth_authorization_codes CASCADE;
DROP TABLE IF EXISTS public.oauth_client_states CASCADE;
DROP TABLE IF EXISTS public.oauth_connection_secrets CASCADE;
DROP TABLE IF EXISTS public.oauth_connections CASCADE;
DROP TABLE IF EXISTS public.oauth_client_providers CASCADE;
DROP TABLE IF EXISTS public.oauth_server_clients CASCADE;

DROP TABLE IF EXISTS public.api_inbound_events CASCADE;
DROP TABLE IF EXISTS public.api_inbound_integrations CASCADE;
DROP TABLE IF EXISTS public.external_entity_mappings CASCADE;
DROP TABLE IF EXISTS public.api_webhook_attempts CASCADE;
DROP TABLE IF EXISTS public.api_webhook_deliveries CASCADE;
DROP TABLE IF EXISTS public.api_outbox_events CASCADE;
DROP TABLE IF EXISTS public.api_webhook_secrets CASCADE;
DROP TABLE IF EXISTS public.api_webhooks CASCADE;
DROP TABLE IF EXISTS public.api_rate_limit_buckets CASCADE;
DROP TABLE IF EXISTS public.api_audit_logs CASCADE;
DROP TABLE IF EXISTS public.api_idempotency_keys CASCADE;
DROP TABLE IF EXISTS public.api_request_logs CASCADE;
DROP TABLE IF EXISTS public.api_keys CASCADE;
DROP TABLE IF EXISTS public.api_workspaces CASCADE;

-- Remove the OAuth encryption key without selecting or returning its value.
DELETE FROM vault.secrets WHERE name = 'OAUTH_TOKEN_ENCRYPTION_KEY';
