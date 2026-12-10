-- Restrict direct client updates to operational connection fields only.
revoke update on public.oauth_user_connections from authenticated;
grant update (status, updated_at) on public.oauth_user_connections to authenticated;

-- Keep sensitive OAuth and integration tables service-role-only.
revoke all on public.oauth_server_tokens from anon, authenticated;
revoke all on public.oauth_authorization_codes from anon, authenticated;
revoke all on public.oauth_user_connection_secrets from anon, authenticated;
revoke all on public.integration_outbox_events from anon, authenticated;
