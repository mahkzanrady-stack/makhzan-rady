-- Integration Hub: Vault secret management (service_role only) + admin-only
-- read policies for integration operation logs.
-- Secrets are never returned by the list function; values are only written
-- through the upsert function and only ever read server-side by existing
-- readers (get_oauth_vault_secrets / env fallback).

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
    'SYSTEM_DISPATCH_SECRET',
    'KASSEBNI_APP_ORIGIN',
    'KASSEBNI_WEBHOOK_URL',
    'KASSEBNI_WEBHOOK_SECRET',
    'KASSEBNI_CLIENT_ID',
    'KASSEBNI_CLIENT_SECRET',
    'KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL',
    'MODRATOR_APP_ORIGIN',
    'MODRATOR_WEBHOOK_URL',
    'MODRATOR_WEBHOOK_SECRET',
    'MODRATOR_CLIENT_ID',
    'MODRATOR_CLIENT_SECRET',
    'MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL'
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

create or replace function public.integration_vault_list_secret_names(p_names text[])
returns table (name text, updated_at timestamptz)
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  return query
  select s.name, s.updated_at
  from vault.secrets s
  where s.name = any (p_names);
end;
$$;

revoke all on function public.integration_vault_list_secret_names(text[]) from public, anon, authenticated;
grant execute on function public.integration_vault_list_secret_names(text[]) to service_role;

-- Operation logs: server-side reads go through service_role (bypasses RLS).
-- The only authenticated read path is an explicit admin-only policy.
alter table public.integration_inbox_events enable row level security;
alter table public.integration_outbox_events enable row level security;

revoke select on public.integration_inbox_events from anon;
revoke select on public.integration_outbox_events from anon;

drop policy if exists integration_inbox_events_admin_read on public.integration_inbox_events;
create policy integration_inbox_events_admin_read
  on public.integration_inbox_events
  for select
  to authenticated
  using (public.has_role(auth.uid(), 'admin'));

drop policy if exists integration_outbox_events_admin_read on public.integration_outbox_events;
create policy integration_outbox_events_admin_read
  on public.integration_outbox_events
  for select
  to authenticated
  using (public.has_role(auth.uid(), 'admin'));
