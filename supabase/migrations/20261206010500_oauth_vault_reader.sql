create or replace function public.get_oauth_vault_secrets(p_names text[])
returns jsonb
language sql
security definer
set search_path = public, vault
as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets
  where name = any (p_names);
$$;

revoke all on function public.get_oauth_vault_secrets(text[]) from public, anon, authenticated;
grant execute on function public.get_oauth_vault_secrets(text[]) to service_role;
