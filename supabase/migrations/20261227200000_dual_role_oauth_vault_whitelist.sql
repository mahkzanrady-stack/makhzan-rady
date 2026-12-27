-- Dual-role OAuth vault whitelist: allow the extra endpoint/redirect secret
-- names needed for the generic external OAuth client (kassebni + modrator).
-- The function stays SECURITY DEFINER and executable by service_role only.
-- Secret values are never returned here; values are only written through this
-- function and only ever read server-side by existing vault readers.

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

  if v_existing_id is null then
    perform vault.create_secret(p_secret, p_name, p_description);
  else
    perform vault.update_secret(v_existing_id, p_secret, p_description);
  end if;
end;
$$;

revoke all on function public.integration_vault_upsert_secret(text, text, text) from public, anon, authenticated;
grant execute on function public.integration_vault_upsert_secret(text, text, text) to service_role;

-- The generic external OAuth client stores short-lived PKCE states and user
-- connections for both dual-role providers, not only Modrator.
alter table public.oauth_client_states
  drop constraint if exists oauth_client_states_provider_check;
alter table public.oauth_client_states
  add constraint oauth_client_states_provider_check
  check (provider in ('modrator', 'kassebni'));

alter table public.oauth_user_connections
  drop constraint if exists oauth_user_connections_provider_check;
alter table public.oauth_user_connections
  add constraint oauth_user_connections_provider_check
  check (provider in ('modrator', 'kassebni'));
