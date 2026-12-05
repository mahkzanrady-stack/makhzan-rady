-- Admin-managed outbound OAuth providers. Existing fixed providers and token rows remain intact.
CREATE TABLE IF NOT EXISTS public.oauth_client_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id text NOT NULL UNIQUE CHECK (app_id ~ '^oauthp_[0-9a-f]{32}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  logo_url text CHECK (logo_url IS NULL OR char_length(logo_url) <= 2048),
  issuer_url text CHECK (issuer_url IS NULL OR char_length(issuer_url) <= 2048),
  discovery_url text CHECK (discovery_url IS NULL OR char_length(discovery_url) <= 2048),
  authorization_url text CHECK (authorization_url IS NULL OR char_length(authorization_url) <= 2048),
  token_url text CHECK (token_url IS NULL OR char_length(token_url) <= 2048),
  revocation_url text CHECK (revocation_url IS NULL OR char_length(revocation_url) <= 2048),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 512),
  client_secret_ciphertext text,
  token_endpoint_auth_method text NOT NULL DEFAULT 'client_secret_basic'
    CHECK (token_endpoint_auth_method IN ('client_secret_basic', 'client_secret_post', 'none')),
  pkce_method text NOT NULL DEFAULT 'S256' CHECK (pkce_method IN ('S256', 'none')),
  scopes text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(scopes) <= 100),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'active', 'disabled')),
  last_tested_at timestamptz,
  last_test_ok boolean,
  last_test_error text CHECK (last_test_error IS NULL OR char_length(last_test_error) <= 160),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_client_providers_secret_mode_check CHECK (
    (token_endpoint_auth_method = 'none' AND client_secret_ciphertext IS NULL)
    OR (token_endpoint_auth_method <> 'none' AND client_secret_ciphertext IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS oauth_client_providers_active_idx
  ON public.oauth_client_providers (name) WHERE status = 'active';

ALTER TABLE public.oauth_client_providers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.oauth_client_providers FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.oauth_client_providers TO service_role;
CREATE POLICY oauth_client_providers_deny_client
  ON public.oauth_client_providers FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP TRIGGER IF EXISTS touch_oauth_client_providers_updated_at ON public.oauth_client_providers;
CREATE TRIGGER touch_oauth_client_providers_updated_at
  BEFORE UPDATE ON public.oauth_client_providers
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- The outbound client supports providers that require PKCE as well as legacy
-- Authorization Code providers which do not advertise PKCE.
ALTER TABLE public.oauth_client_states
  ALTER COLUMN code_verifier_ciphertext DROP NOT NULL;
ALTER TABLE public.oauth_client_states
  ADD COLUMN IF NOT EXISTS test_connection boolean NOT NULL DEFAULT false;
