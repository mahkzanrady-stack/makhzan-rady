-- Make integration_vault_upsert_secret safe when the secret already exists
-- or when concurrent saves race on Vault's unique secret name.

create or replace function public.integration_vault_upsert_secret(
  p_name text,
  p_secret text,
  p_description text default null
)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_existing_id uuid;
begin
  if p_name is null or p_name not in (
    'DAFTER_APP_URL',
    'DAFTER_MODRATOR_REDIRECT_URI',
    'DAFTER_KASSEBNI_REDIRECT_URI',
    'SYSTEM_DISPATCH_SECRET',
    'KASSEBNI_APP_ORIGIN',
    'KASSEBNI_WEBHOOK_URL',
    'KASSEBNI_WEBHOOK_SECRET',
    'KASSEBNI_CLIENT_ID',
    'KASSEBNI_CLIENT_SECRET',
    'KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL',
    'KASSEBNI_AUTHORIZE_URL',
    'KASSEBNI_TOKEN_URL',
    'KASSEBNI_USERINFO_URL',
    'KASSEBNI_REVOKE_URL',
    'MODRATOR_APP_ORIGIN',
    'MODRATOR_WEBHOOK_URL',
    'MODRATOR_WEBHOOK_SECRET',
    'MODRATOR_CLIENT_ID',
    'MODRATOR_CLIENT_SECRET',
    'MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL',
    'MODRATOR_AUTHORIZE_URL',
    'MODRATOR_TOKEN_URL',
    'MODRATOR_USERINFO_URL',
    'MODRATOR_REVOKE_URL'
  ) then
    raise exception 'integration_vault_secret_name_not_allowed' using errcode = '42501';
  end if;

  if p_secret is null or btrim(p_secret) = '' then
    raise exception 'integration_vault_secret_empty' using errcode = '22023';
  end if;

  select id into v_existing_id
  from vault.secrets
  where name = p_name
  limit 1;

  if v_existing_id is not null then
    perform vault.update_secret(v_existing_id, p_secret, p_description);
  else
    begin
      perform vault.create_secret(p_secret, p_name, p_description);
    exception when unique_violation then
      select id into v_existing_id
      from vault.secrets
      where name = p_name
      limit 1;

      if v_existing_id is null then
        raise;
      end if;

      perform vault.update_secret(v_existing_id, p_secret, p_description);
    end;
  end if;
end;
$$;

revoke all on function public.integration_vault_upsert_secret(text, text, text) from public, anon, authenticated;
grant execute on function public.integration_vault_upsert_secret(text, text, text) to service_role;
