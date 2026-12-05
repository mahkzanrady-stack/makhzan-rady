-- Dafter OAuth Integrations Layer (independent from Public API v1)
-- Supports Dafter as both OAuth 2.0 + PKCE Authorization Server and OAuth Client.

CREATE TABLE public.oauth_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.api_workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 64),
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  status text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'needs_reauth')),
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scopes) = 'array'),
  external_account_ref text,
  token_expires_at timestamptz,
  connected_at timestamptz,
  last_refreshed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_connections_workspace_owner_fk
    FOREIGN KEY (workspace_id, owner_user_id)
    REFERENCES public.api_workspaces(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT oauth_connections_unique_workspace_app_dir
    UNIQUE (workspace_id, app_id, direction)
);

CREATE INDEX oauth_connections_owner_idx ON public.oauth_connections (owner_user_id, app_id);
CREATE INDEX oauth_connections_workspace_app_idx ON public.oauth_connections (workspace_id, app_id);

GRANT SELECT ON public.oauth_connections TO authenticated;
GRANT ALL ON public.oauth_connections TO service_role;

ALTER TABLE public.oauth_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY oauth_connections_owner_select
  ON public.oauth_connections
  FOR SELECT
  TO authenticated
  USING (owner_user_id = (select auth.uid()));

CREATE TRIGGER touch_oauth_connections_updated_at
  BEFORE UPDATE ON public.oauth_connections
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Encrypted outbound OAuth tokens (server-only access, never readable by browser)
CREATE TABLE public.oauth_connection_secrets (
  connection_id uuid PRIMARY KEY REFERENCES public.oauth_connections(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.api_workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  access_token_ciphertext text NOT NULL,
  refresh_token_ciphertext text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_connection_secrets_workspace_owner_fk
    FOREIGN KEY (workspace_id, owner_user_id)
    REFERENCES public.api_workspaces(id, owner_user_id) ON DELETE CASCADE
);

CREATE INDEX oauth_connection_secrets_workspace_idx ON public.oauth_connection_secrets (workspace_id, owner_user_id);

GRANT ALL ON public.oauth_connection_secrets TO service_role;

ALTER TABLE public.oauth_connection_secrets ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER touch_oauth_connection_secrets_updated_at
  BEFORE UPDATE ON public.oauth_connection_secrets
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Outbound OAuth Client CSRF state + encrypted PKCE verifier (server-only)
CREATE TABLE public.oauth_client_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.api_workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 64),
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  code_verifier_ciphertext text NOT NULL,
  redirect_uri text NOT NULL CHECK (char_length(redirect_uri) BETWEEN 1 AND 2048),
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scopes) = 'array'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_client_states_workspace_owner_fk
    FOREIGN KEY (workspace_id, owner_user_id)
    REFERENCES public.api_workspaces(id, owner_user_id) ON DELETE CASCADE
);

CREATE INDEX oauth_client_states_workspace_idx ON public.oauth_client_states (workspace_id, owner_user_id);
CREATE INDEX oauth_client_states_expires_idx ON public.oauth_client_states (expires_at);

GRANT ALL ON public.oauth_client_states TO service_role;

ALTER TABLE public.oauth_client_states ENABLE ROW LEVEL SECURITY;

-- Inbound OAuth Server single-use authorization codes with mandatory PKCE S256 (server-only)
CREATE TABLE public.oauth_authorization_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.api_workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 64),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 128),
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  redirect_uri text NOT NULL CHECK (char_length(redirect_uri) BETWEEN 1 AND 2048),
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scopes) = 'array'),
  code_challenge text NOT NULL CHECK (char_length(code_challenge) BETWEEN 43 AND 128),
  code_challenge_method text NOT NULL DEFAULT 'S256' CHECK (code_challenge_method = 'S256'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_authorization_codes_workspace_owner_fk
    FOREIGN KEY (workspace_id, owner_user_id)
    REFERENCES public.api_workspaces(id, owner_user_id) ON DELETE CASCADE
);

CREATE INDEX oauth_authorization_codes_workspace_idx ON public.oauth_authorization_codes (workspace_id, owner_user_id);
CREATE INDEX oauth_authorization_codes_expires_idx ON public.oauth_authorization_codes (expires_at);

GRANT ALL ON public.oauth_authorization_codes TO service_role;

ALTER TABLE public.oauth_authorization_codes ENABLE ROW LEVEL SECURITY;

-- Inbound OAuth Server issued tokens (SHA-256 hashes only, supports rotation & replay detection)
CREATE TABLE public.oauth_server_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.oauth_connections(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.api_workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 64),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 128),
  token_family_id uuid NOT NULL DEFAULT gen_random_uuid(),
  source_code_id uuid REFERENCES public.oauth_authorization_codes(id) ON DELETE SET NULL,
  access_token_hash text NOT NULL UNIQUE CHECK (access_token_hash ~ '^[0-9a-f]{64}$'),
  refresh_token_hash text NOT NULL UNIQUE CHECK (refresh_token_hash ~ '^[0-9a-f]{64}$'),
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scopes) = 'array'),
  access_expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz NOT NULL,
  rotated_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_server_tokens_workspace_owner_fk
    FOREIGN KEY (workspace_id, owner_user_id)
    REFERENCES public.api_workspaces(id, owner_user_id) ON DELETE CASCADE
);

CREATE INDEX oauth_server_tokens_connection_idx ON public.oauth_server_tokens (connection_id);
CREATE INDEX oauth_server_tokens_family_idx ON public.oauth_server_tokens (token_family_id);
CREATE INDEX oauth_server_tokens_source_code_idx ON public.oauth_server_tokens (source_code_id);
CREATE INDEX oauth_server_tokens_workspace_idx ON public.oauth_server_tokens (workspace_id, owner_user_id);

GRANT ALL ON public.oauth_server_tokens TO service_role;

ALTER TABLE public.oauth_server_tokens ENABLE ROW LEVEL SECURITY;

-- OAuth Audit Events (no tokens or secrets ever stored)
CREATE TABLE public.oauth_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.api_workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 64),
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 80),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_audit_events_workspace_owner_fk
    FOREIGN KEY (workspace_id, owner_user_id)
    REFERENCES public.api_workspaces(id, owner_user_id) ON DELETE CASCADE
);

CREATE INDEX oauth_audit_events_owner_created_idx ON public.oauth_audit_events (owner_user_id, created_at DESC);
CREATE INDEX oauth_audit_events_workspace_idx ON public.oauth_audit_events (workspace_id, owner_user_id);
CREATE INDEX oauth_audit_events_actor_idx ON public.oauth_audit_events (actor_user_id);

GRANT SELECT ON public.oauth_audit_events TO authenticated;
GRANT ALL ON public.oauth_audit_events TO service_role;

ALTER TABLE public.oauth_audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY oauth_audit_events_owner_select
  ON public.oauth_audit_events
  FOR SELECT
  TO authenticated
  USING (owner_user_id = (select auth.uid()));
