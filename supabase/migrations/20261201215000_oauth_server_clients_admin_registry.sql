-- Admin-managed OAuth Authorization Server clients.
-- Client secrets are stored only as SHA-256 hashes for verification and AES-GCM
-- ciphertext for explicit, audited reveal by a server-authorized administrator.
CREATE TABLE public.oauth_server_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id text NOT NULL UNIQUE CHECK (app_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  client_id text NOT NULL UNIQUE CHECK (char_length(client_id) BETWEEN 1 AND 128),
  secret_hash text CHECK (secret_hash IS NULL OR secret_hash ~ '^[0-9a-f]{64}$'),
  secret_ciphertext text,
  redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 20),
  allowed_scopes text[] NOT NULL CHECK (cardinality(allowed_scopes) BETWEEN 1 AND 5),
  is_active boolean NOT NULL DEFAULT true,
  is_public boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_secret_rotated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_server_clients_secret_mode_check CHECK (
    (is_public AND secret_hash IS NULL AND secret_ciphertext IS NULL)
    OR
    (NOT is_public AND secret_hash IS NOT NULL AND secret_ciphertext IS NOT NULL)
  )
);

CREATE INDEX oauth_server_clients_active_idx
  ON public.oauth_server_clients (client_id)
  WHERE is_active;

ALTER TABLE public.oauth_server_clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.oauth_server_clients FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.oauth_server_clients TO service_role;

-- Explicit defense-in-depth: browser roles cannot read or mutate registrations.
CREATE POLICY oauth_server_clients_deny_client
  ON public.oauth_server_clients
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);
