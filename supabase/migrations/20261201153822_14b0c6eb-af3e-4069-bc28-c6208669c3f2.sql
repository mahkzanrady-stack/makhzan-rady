-- Explicit deny policies for server-only OAuth secret/token tables (service_role bypasses RLS)
CREATE POLICY oauth_connection_secrets_deny_client
  ON public.oauth_connection_secrets
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY oauth_client_states_deny_client
  ON public.oauth_client_states
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY oauth_authorization_codes_deny_client
  ON public.oauth_authorization_codes
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY oauth_server_tokens_deny_client
  ON public.oauth_server_tokens
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

-- Covering indexes for foreign keys
CREATE INDEX oauth_connections_workspace_owner_idx
  ON public.oauth_connections (workspace_id, owner_user_id);

CREATE INDEX oauth_connection_secrets_owner_idx
  ON public.oauth_connection_secrets (owner_user_id);

CREATE INDEX oauth_client_states_owner_idx
  ON public.oauth_client_states (owner_user_id);

CREATE INDEX oauth_authorization_codes_owner_idx
  ON public.oauth_authorization_codes (owner_user_id);

CREATE INDEX oauth_server_tokens_owner_idx
  ON public.oauth_server_tokens (owner_user_id);
