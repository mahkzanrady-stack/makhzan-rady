-- Generalize OAuth installation ownership across all integration apps.
-- App-specific installation tables remain optional extensions (for example Modrator).

create or replace function public.validate_oauth_installation_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.installation_id is null then
    return new;
  end if;

  if not exists (
    select 1
    from public.integration_installations
    where installation_id = new.installation_id
      and user_id = new.user_id
      and client_id = new.client_id
      and status = 'active'
  ) then
    raise exception 'oauth_installation_owner_invalid' using errcode = '23503';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_oauth_installation_owner() from public, anon, authenticated;
grant execute on function public.validate_oauth_installation_owner() to service_role;

alter table public.oauth_authorization_codes
  drop constraint if exists oauth_authorization_codes_installation_owner_fk,
  drop constraint if exists oauth_authorization_codes_installation_scope_check,
  drop constraint if exists oauth_authorization_codes_generic_installation_scope_check;

alter table public.oauth_authorization_codes
  add constraint oauth_authorization_codes_generic_installation_scope_check
  check ((scopes <@ array['user:profile']::text[]) = (installation_id is null));

drop trigger if exists oauth_authorization_codes_validate_installation_owner
  on public.oauth_authorization_codes;
create trigger oauth_authorization_codes_validate_installation_owner
  before insert or update of installation_id, user_id, client_id
  on public.oauth_authorization_codes
  for each row
  execute function public.validate_oauth_installation_owner();

alter table public.oauth_server_tokens
  drop constraint if exists oauth_server_tokens_installation_owner_fk,
  drop constraint if exists oauth_server_tokens_installation_scope_check,
  drop constraint if exists oauth_server_tokens_generic_installation_scope_check;

alter table public.oauth_server_tokens
  add constraint oauth_server_tokens_generic_installation_scope_check
  check ((scopes <@ array['user:profile']::text[]) = (installation_id is null));

drop trigger if exists oauth_server_tokens_validate_installation_owner
  on public.oauth_server_tokens;
create trigger oauth_server_tokens_validate_installation_owner
  before insert or update of installation_id, user_id, client_id
  on public.oauth_server_tokens
  for each row
  execute function public.validate_oauth_installation_owner();
