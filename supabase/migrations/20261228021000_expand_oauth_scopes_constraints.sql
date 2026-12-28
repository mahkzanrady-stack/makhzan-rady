-- Expand the supported OAuth scopes for the three OAuth server tables.

alter table public.oauth_server_clients
  drop constraint if exists oauth_server_clients_scopes_supported;
alter table public.oauth_server_clients
  add constraint oauth_server_clients_scopes_supported
  check (
    allowed_scopes <@ ARRAY[
      'user:profile'::text,
      'delivery_catalog:read'::text,
      'orders:read'::text,
      'orders:write'::text,
      'inventory:read'::text,
      'inventory:write'::text,
      'merchants:write'::text,
      'balances:write'::text,
      'commissions:write'::text
    ]
  );

alter table public.oauth_authorization_codes
  drop constraint if exists oauth_authorization_codes_scopes_supported;
alter table public.oauth_authorization_codes
  add constraint oauth_authorization_codes_scopes_supported
  check (
    scopes <@ ARRAY[
      'user:profile'::text,
      'delivery_catalog:read'::text,
      'orders:read'::text,
      'orders:write'::text,
      'inventory:read'::text,
      'inventory:write'::text,
      'merchants:write'::text,
      'balances:write'::text,
      'commissions:write'::text
    ]
  );

alter table public.oauth_server_tokens
  drop constraint if exists oauth_server_tokens_scopes_supported;
alter table public.oauth_server_tokens
  add constraint oauth_server_tokens_scopes_supported
  check (
    scopes <@ ARRAY[
      'user:profile'::text,
      'delivery_catalog:read'::text,
      'orders:read'::text,
      'orders:write'::text,
      'inventory:read'::text,
      'inventory:write'::text,
      'merchants:write'::text,
      'balances:write'::text,
      'commissions:write'::text
    ]
  );
