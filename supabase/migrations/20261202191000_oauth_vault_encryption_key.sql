-- Stable OAuth encryption-key management backed by Supabase Vault.
-- The environment variable remains the application-level primary source.
-- These RPCs are server-only: Vault key material is never returned to a browser role.

CREATE OR REPLACE FUNCTION public.oauth_encryption_key_vault_ready()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets
    WHERE name = 'OAUTH_TOKEN_ENCRYPTION_KEY'
      AND decrypted_secret IS NOT NULL
      AND length(decrypted_secret) >= 32
    LIMIT 1
  );
$$;

CREATE OR REPLACE FUNCTION public.get_oauth_encryption_key()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
  SELECT decrypted_secret
  FROM vault.decrypted_secrets
  WHERE name = 'OAUTH_TOKEN_ENCRYPTION_KEY'
    AND decrypted_secret IS NOT NULL
    AND length(decrypted_secret) >= 32
  ORDER BY created_at
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.initialize_oauth_encryption_key_vault()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
BEGIN
  -- Serialize initialization calls and never overwrite an existing key.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('dafter.oauth_token_encryption_key.v1', 0)
  );

  IF EXISTS (
    SELECT 1
    FROM vault.secrets
    WHERE name = 'OAUTH_TOKEN_ENCRYPTION_KEY'
    LIMIT 1
  ) THEN
    RETURN false;
  END IF;

  PERFORM vault.create_secret(
    pg_catalog.encode(extensions.gen_random_bytes(32), 'hex'),
    'OAUTH_TOKEN_ENCRYPTION_KEY',
    'Dafter OAuth AES-256-GCM encryption key',
    NULL::uuid
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.oauth_encryption_key_vault_ready() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_oauth_encryption_key() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.initialize_oauth_encryption_key_vault() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oauth_encryption_key_vault_ready() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_oauth_encryption_key() TO service_role;
GRANT EXECUTE ON FUNCTION public.initialize_oauth_encryption_key_vault() TO service_role;
