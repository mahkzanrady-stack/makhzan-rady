-- Dafter <-> Modrator OAuth 2.0 foundation.
-- Raw provider-issued access/refresh tokens and authorization codes are never stored.
-- Credentials and client-side connection secrets are service-role-only.

CREATE TABLE public.oauth_server_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL UNIQUE,
  client_secret_hash text NOT NULL,
  name text NOT NULL,
  redirect_uris text[] NOT NULL DEFAULT '{}',
  allowed_scopes text[] NOT NULL DEFAULT ARRAY['user:profile']::text[],
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_server_clients_client_id_nonempty CHECK (length(client_id) BETWEEN 8 AND 200),
  CONSTRAINT oauth_server_clients_secret_hash_sha256 CHECK (client_secret_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT oauth_server_clients_redirects_nonempty CHECK (cardinality(redirect_uris) > 0),
  CONSTRAINT oauth_server_clients_scopes_supported CHECK (allowed_scopes <@ ARRAY['user:profile']::text[])
);

CREATE TABLE public.oauth_authorization_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  client_id uuid NOT NULL REFERENCES public.oauth_server_clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL DEFAULT 'S256' CHECK (code_challenge_method = 'S256'),
  scopes text[] NOT NULL DEFAULT ARRAY['user:profile']::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  expires_at timestamptz NOT NULL,
  CONSTRAINT oauth_authorization_codes_scopes_supported CHECK (scopes <@ ARRAY['user:profile']::text[]),
  CONSTRAINT oauth_authorization_codes_short_lived CHECK (expires_at <= created_at + interval '6 minutes')
);
CREATE INDEX oauth_authorization_codes_expiry_idx ON public.oauth_authorization_codes (expires_at);

CREATE TABLE public.oauth_server_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_family_id uuid NOT NULL DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.oauth_server_clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token_hash text NOT NULL UNIQUE CHECK (access_token_hash ~ '^[0-9a-f]{64}$'),
  refresh_token_hash text NOT NULL UNIQUE CHECK (refresh_token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL DEFAULT ARRAY['user:profile']::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  rotated_at timestamptz,
  replay_detected_at timestamptz,
  replaced_by_token_id uuid REFERENCES public.oauth_server_tokens(id) ON DELETE SET NULL,
  CONSTRAINT oauth_server_tokens_scopes_supported CHECK (scopes <@ ARRAY['user:profile']::text[]),
  CONSTRAINT oauth_server_tokens_expiry_order CHECK (refresh_expires_at > expires_at)
);
CREATE INDEX oauth_server_tokens_family_idx ON public.oauth_server_tokens (token_family_id);
CREATE INDEX oauth_server_tokens_user_client_idx ON public.oauth_server_tokens (user_id, client_id);

CREATE TABLE public.oauth_user_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider = 'modrator'),
  external_user_id text NOT NULL,
  external_account_name text,
  granted_scopes text[] NOT NULL DEFAULT ARRAY['user:profile']::text[],
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disconnected')),
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_user_connections_user_provider_unique UNIQUE (user_id, provider),
  CONSTRAINT oauth_user_connections_scopes_supported CHECK (granted_scopes <@ ARRAY['user:profile']::text[])
);
CREATE INDEX oauth_user_connections_external_idx ON public.oauth_user_connections (provider, external_user_id);

CREATE TABLE public.oauth_user_connection_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL UNIQUE REFERENCES public.oauth_user_connections(id) ON DELETE CASCADE,
  encrypted_access_token text NOT NULL,
  encrypted_refresh_token text NOT NULL,
  access_iv text NOT NULL CHECK (access_iv ~ '^[0-9a-f]{24}$'),
  access_tag text NOT NULL CHECK (access_tag ~ '^[0-9a-f]{32}$'),
  refresh_iv text NOT NULL CHECK (refresh_iv ~ '^[0-9a-f]{24}$'),
  refresh_tag text NOT NULL CHECK (refresh_tag ~ '^[0-9a-f]{32}$'),
  encryption_key_version smallint NOT NULL DEFAULT 1 CHECK (encryption_key_version > 0),
  token_type text NOT NULL DEFAULT 'Bearer' CHECK (token_type = 'Bearer'),
  expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.oauth_client_states (
  state text PRIMARY KEY CHECK (length(state) BETWEEN 40 AND 200),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider = 'modrator'),
  code_verifier text NOT NULL CHECK (length(code_verifier) BETWEEN 43 AND 128),
  redirect_uri text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT oauth_client_states_short_lived CHECK (expires_at <= created_at + interval '11 minutes')
);
CREATE INDEX oauth_client_states_expiry_idx ON public.oauth_client_states (expires_at);

ALTER TABLE public.oauth_server_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_authorization_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_server_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_user_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_user_connection_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_client_states ENABLE ROW LEVEL SECURITY;

CREATE POLICY oauth_user_connections_select_own ON public.oauth_user_connections
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY oauth_user_connections_update_own ON public.oauth_user_connections
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON public.oauth_server_clients, public.oauth_authorization_codes, public.oauth_server_tokens,
  public.oauth_user_connections, public.oauth_user_connection_secrets, public.oauth_client_states
  FROM PUBLIC, anon;
REVOKE ALL ON public.oauth_server_clients, public.oauth_authorization_codes, public.oauth_server_tokens,
  public.oauth_user_connection_secrets, public.oauth_client_states
  FROM authenticated;
REVOKE INSERT, DELETE ON public.oauth_user_connections FROM authenticated;
GRANT SELECT, UPDATE ON public.oauth_user_connections TO authenticated;
GRANT ALL ON public.oauth_server_clients, public.oauth_authorization_codes, public.oauth_server_tokens,
  public.oauth_user_connections, public.oauth_user_connection_secrets, public.oauth_client_states
  TO service_role;

-- Refresh-token rotation runs in one transaction. Reuse of an already rotated
-- refresh token revokes every token in its family before returning invalid.
CREATE OR REPLACE FUNCTION public.oauth_rotate_server_refresh_token(
  p_client_row_id uuid,
  p_old_refresh_token_hash text,
  p_new_access_token_hash text,
  p_new_refresh_token_hash text
)
RETURNS TABLE(status text, user_id uuid, client_row_id uuid, token_family_id uuid, scopes text[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old public.oauth_server_tokens%ROWTYPE;
  v_new_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_old
  FROM public.oauth_server_tokens t
  WHERE t.refresh_token_hash = p_old_refresh_token_hash
    AND t.client_id = p_client_row_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text[];
    RETURN;
  END IF;

  IF v_old.revoked_at IS NOT NULL THEN
    IF v_old.replaced_by_token_id IS NOT NULL THEN
      UPDATE public.oauth_server_tokens t
      SET revoked_at = COALESCE(t.revoked_at, now()),
          replay_detected_at = COALESCE(t.replay_detected_at, now())
      WHERE t.token_family_id = v_old.token_family_id;
      RAISE LOG 'OAuth refresh token reuse detected for client %, family %', v_old.client_id, v_old.token_family_id;
    END IF;
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text[];
    RETURN;
  END IF;

  IF v_old.refresh_expires_at <= now() THEN
    UPDATE public.oauth_server_tokens SET revoked_at = now() WHERE id = v_old.id;
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text[];
    RETURN;
  END IF;

  INSERT INTO public.oauth_server_tokens (
    id, token_family_id, client_id, user_id, access_token_hash, refresh_token_hash,
    scopes, expires_at, refresh_expires_at
  ) VALUES (
    v_new_id, v_old.token_family_id, v_old.client_id, v_old.user_id,
    p_new_access_token_hash, p_new_refresh_token_hash, v_old.scopes,
    now() + interval '1 hour', now() + interval '30 days'
  );

  UPDATE public.oauth_server_tokens
  SET revoked_at = now(), rotated_at = now(), replaced_by_token_id = v_new_id
  WHERE id = v_old.id;

  RETURN QUERY SELECT 'ok'::text, v_old.user_id, v_old.client_id, v_old.token_family_id, v_old.scopes;
END;
$$;

REVOKE ALL ON FUNCTION public.oauth_rotate_server_refresh_token(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oauth_rotate_server_refresh_token(uuid, text, text, text) TO service_role;
