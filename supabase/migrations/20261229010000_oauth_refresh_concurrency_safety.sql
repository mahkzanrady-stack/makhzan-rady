-- Keep a concurrent refresh request from revoking an otherwise valid token family.
-- The first request rotates the token under row locking; a later request using
-- the same refresh token receives invalid_grant without destroying the family.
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
  FROM public.oauth_server_tokens AS t
  WHERE t.refresh_token_hash = p_old_refresh_token_hash
    AND t.client_id = p_client_row_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text[];
    RETURN;
  END IF;

  -- A second concurrent request may see the already-rotated row. Do not
  -- revoke the whole family: the first rotation remains valid and the client
  -- can continue with the newly issued refresh token.
  IF v_old.revoked_at IS NOT NULL THEN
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
    scopes, expires_at, refresh_expires_at, installation_id
  ) VALUES (
    v_new_id, v_old.token_family_id, v_old.client_id, v_old.user_id,
    p_new_access_token_hash, p_new_refresh_token_hash, v_old.scopes,
    now() + interval '1 hour', now() + interval '30 days', v_old.installation_id
  );

  UPDATE public.oauth_server_tokens
  SET revoked_at = now(), rotated_at = now(), replaced_by_token_id = v_new_id
  WHERE id = v_old.id;

  RETURN QUERY SELECT 'ok'::text, v_old.user_id, v_old.client_id, v_old.token_family_id, v_old.scopes;
END;
$$;

REVOKE ALL ON FUNCTION public.oauth_rotate_server_refresh_token(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oauth_rotate_server_refresh_token(uuid, text, text, text) TO service_role;
