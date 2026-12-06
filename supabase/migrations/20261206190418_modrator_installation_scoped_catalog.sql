-- Bind each Modrator workspace installation to the Dafter OAuth grant that approved it.
-- Modrator creates installation_id; Dafter stores it as an external stable identifier.

create table if not exists public.dafter_modrator_installations (
  installation_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references public.oauth_server_clients(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (installation_id, user_id, client_id)
);
create index if not exists dafter_modrator_installations_owner_idx
  on public.dafter_modrator_installations(user_id, client_id, status);
alter table public.dafter_modrator_installations enable row level security;
revoke all on public.dafter_modrator_installations from public, anon, authenticated;
grant all on public.dafter_modrator_installations to service_role;

alter table public.oauth_authorization_codes
  add column if not exists installation_id uuid;
alter table public.oauth_server_tokens
  add column if not exists installation_id uuid;

alter table public.oauth_authorization_codes
  drop constraint if exists oauth_authorization_codes_scopes_supported,
  drop constraint if exists oauth_authorization_codes_installation_owner_fk,
  drop constraint if exists oauth_authorization_codes_installation_scope_check;
alter table public.oauth_authorization_codes
  add constraint oauth_authorization_codes_scopes_supported
    check (scopes <@ array['user:profile', 'delivery_catalog:read']::text[]),
  add constraint oauth_authorization_codes_installation_owner_fk
    foreign key (installation_id, user_id, client_id)
    references public.dafter_modrator_installations(installation_id, user_id, client_id)
    on delete restrict,
  add constraint oauth_authorization_codes_installation_scope_check
    check (('delivery_catalog:read' = any(scopes)) = (installation_id is not null));

alter table public.oauth_server_tokens
  drop constraint if exists oauth_server_tokens_scopes_supported,
  drop constraint if exists oauth_server_tokens_installation_owner_fk,
  drop constraint if exists oauth_server_tokens_installation_scope_check;
alter table public.oauth_server_tokens
  add constraint oauth_server_tokens_scopes_supported
    check (scopes <@ array['user:profile', 'delivery_catalog:read']::text[]),
  add constraint oauth_server_tokens_installation_owner_fk
    foreign key (installation_id, user_id, client_id)
    references public.dafter_modrator_installations(installation_id, user_id, client_id)
    on delete restrict,
  add constraint oauth_server_tokens_installation_scope_check
    check (('delivery_catalog:read' = any(scopes)) = (installation_id is not null));

create or replace function public.register_dafter_modrator_installation(
  p_installation_id uuid,
  p_user_id uuid,
  p_client_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_installation_id uuid;
begin
  insert into public.dafter_modrator_installations (installation_id, user_id, client_id, status)
  values (p_installation_id, p_user_id, p_client_id, 'active')
  on conflict (installation_id) do update
    set status = 'active', updated_at = now()
    where dafter_modrator_installations.user_id = excluded.user_id
      and dafter_modrator_installations.client_id = excluded.client_id
  returning installation_id into v_installation_id;
  return v_installation_id is not null;
end;
$$;
revoke all on function public.register_dafter_modrator_installation(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.register_dafter_modrator_installation(uuid, uuid, uuid) to service_role;

-- Keep rotated tokens attached to the same installation and owner.
create or replace function public.oauth_rotate_server_refresh_token(
  p_client_row_id uuid,
  p_old_refresh_token_hash text,
  p_new_access_token_hash text,
  p_new_refresh_token_hash text
)
returns table(status text, user_id uuid, client_row_id uuid, token_family_id uuid, scopes text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_old public.oauth_server_tokens%rowtype;
  v_new_id uuid := gen_random_uuid();
begin
  select * into v_old
  from public.oauth_server_tokens t
  where t.refresh_token_hash = p_old_refresh_token_hash
    and t.client_id = p_client_row_id
  for update;

  if not found then
    return query select 'invalid'::text, null::uuid, null::uuid, null::uuid, null::text[];
    return;
  end if;

  if v_old.revoked_at is not null then
    if v_old.replaced_by_token_id is not null then
      update public.oauth_server_tokens t
      set revoked_at = coalesce(t.revoked_at, now()),
          replay_detected_at = coalesce(t.replay_detected_at, now())
      where t.token_family_id = v_old.token_family_id;
      raise log 'OAuth refresh token reuse detected for client %, family %', v_old.client_id, v_old.token_family_id;
    end if;
    return query select 'invalid'::text, null::uuid, null::uuid, null::uuid, null::text[];
    return;
  end if;

  if v_old.refresh_expires_at <= now() then
    update public.oauth_server_tokens set revoked_at = now() where id = v_old.id;
    return query select 'invalid'::text, null::uuid, null::uuid, null::uuid, null::text[];
    return;
  end if;

  insert into public.oauth_server_tokens (
    id, token_family_id, client_id, user_id, access_token_hash, refresh_token_hash,
    scopes, expires_at, refresh_expires_at, installation_id
  ) values (
    v_new_id, v_old.token_family_id, v_old.client_id, v_old.user_id,
    p_new_access_token_hash, p_new_refresh_token_hash, v_old.scopes,
    now() + interval '1 hour', now() + interval '30 days', v_old.installation_id
  );

  update public.oauth_server_tokens
  set revoked_at = now(), rotated_at = now(), replaced_by_token_id = v_new_id
  where id = v_old.id;

  return query select 'ok'::text, v_old.user_id, v_old.client_id, v_old.token_family_id, v_old.scopes;
end;
$$;
revoke all on function public.oauth_rotate_server_refresh_token(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.oauth_rotate_server_refresh_token(uuid, text, text, text) to service_role;

-- Modrator's receiver stores version as a 32-bit integer. Fail at the source
-- rather than emitting a rounded or overflowing version value.
alter table public.governorates
  drop constraint if exists governorates_sync_version_modrator_range,
  add constraint governorates_sync_version_modrator_range check (sync_version between 1 and 2147483647);
alter table public.delivery_zones
  drop constraint if exists delivery_zones_sync_version_modrator_range,
  add constraint delivery_zones_sync_version_modrator_range check (sync_version between 1 and 2147483647);

notify pgrst, 'reload schema';
