-- Allow the admin integration hub to remove an external secret by name.

create or replace function public.integration_vault_delete_secret(p_name text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  if p_name is null or p_name not in (
    'DAFTER_APP_URL', 'DAFTER_MODRATOR_REDIRECT_URI', 'DAFTER_KASSEBNI_REDIRECT_URI',
    'SYSTEM_DISPATCH_SECRET', 'KASSEBNI_APP_ORIGIN', 'KASSEBNI_WEBHOOK_URL',
    'KASSEBNI_WEBHOOK_SECRET', 'KASSEBNI_CLIENT_ID', 'KASSEBNI_CLIENT_SECRET',
    'KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL', 'KASSEBNI_AUTHORIZE_URL',
    'KASSEBNI_TOKEN_URL', 'KASSEBNI_USERINFO_URL', 'KASSEBNI_REVOKE_URL',
    'MODRATOR_APP_ORIGIN', 'MODRATOR_WEBHOOK_URL', 'MODRATOR_WEBHOOK_SECRET',
    'MODRATOR_CLIENT_ID', 'MODRATOR_CLIENT_SECRET', 'MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL',
    'MODRATOR_AUTHORIZE_URL', 'MODRATOR_TOKEN_URL', 'MODRATOR_USERINFO_URL', 'MODRATOR_REVOKE_URL'
  ) then
    raise exception 'integration_vault_secret_name_not_allowed' using errcode = '42501';
  end if;

  delete from vault.secrets where name = p_name;
end;
$$;

revoke all on function public.integration_vault_delete_secret(text) from public, anon, authenticated;
grant execute on function public.integration_vault_delete_secret(text) to service_role;
***
