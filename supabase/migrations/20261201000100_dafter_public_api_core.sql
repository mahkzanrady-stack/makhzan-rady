-- Dafter Public API v1: per-account workspace, key storage, request logs,
-- idempotency, rate limiting and webhook delivery groundwork.
-- Existing business records remain owned by profiles.id (user_id); no data is moved.

create table if not exists public.api_workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null unique references public.profiles(id) on delete cascade,
  unique (id, owner_user_id),
  api_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  environment text not null check (environment in ('test', 'live')),
  key_prefix text not null unique,
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  last_four text not null check (char_length(last_four) = 4),
  scopes jsonb not null default '[]'::jsonb check (jsonb_typeof(scopes) = 'array'),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint api_keys_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);

create index if not exists api_keys_owner_created_idx
  on public.api_keys(owner_user_id, created_at desc);
create index if not exists api_keys_workspace_active_idx
  on public.api_keys(workspace_id, key_prefix) where revoked_at is null;

create table if not exists public.api_request_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  api_key_id uuid references public.api_keys(id) on delete set null,
  request_id text not null check (char_length(request_id) between 1 and 120),
  direction text not null default 'inbound' check (direction in ('inbound', 'outbound')),
  method text not null check (char_length(method) between 1 and 12),
  path text not null check (char_length(path) <= 500),
  status_code integer not null check (status_code between 100 and 599),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  request_summary jsonb not null default '{}'::jsonb,
  response_summary jsonb not null default '{}'::jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  constraint api_request_logs_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);
create index if not exists api_request_logs_owner_created_idx
  on public.api_request_logs(owner_user_id, created_at desc);
create index if not exists api_request_logs_workspace_created_idx
  on public.api_request_logs(workspace_id, created_at desc);

create table if not exists public.api_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  api_key_id uuid not null references public.api_keys(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  operation_token uuid not null default gen_random_uuid(),
  state text not null default 'processing' check (state in ('processing', 'completed')),
  response jsonb,
  response_status integer check (response_status is null or response_status between 200 and 599),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  constraint api_idempotency_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade,
  unique (workspace_id, api_key_id, idempotency_key)
);
create index if not exists api_idempotency_expiry_idx
  on public.api_idempotency_keys(expires_at);

create table if not exists public.api_audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  actor_user_id uuid references public.profiles(id) on delete set null,
  action text not null check (char_length(action) between 1 and 120),
  resource_type text not null check (char_length(resource_type) between 1 and 80),
  resource_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint api_audit_logs_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);
create index if not exists api_audit_logs_owner_created_idx
  on public.api_audit_logs(owner_user_id, created_at desc);

create table if not exists public.api_webhooks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  endpoint_url text not null check (char_length(endpoint_url) <= 2048),
  events text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint api_webhooks_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);
create index if not exists api_webhooks_owner_created_idx
  on public.api_webhooks(owner_user_id, created_at desc);

-- Ciphertext is written/read only by the server; encryption keys must never be stored here.
create table if not exists public.api_webhook_secrets (
  webhook_id uuid primary key references public.api_webhooks(id) on delete cascade,
  secret_ciphertext text not null,
  key_version text not null default 'v1',
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);

create table if not exists public.api_outbox_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  event_type text not null check (char_length(event_type) between 1 and 120),
  resource_type text not null check (char_length(resource_type) between 1 and 80),
  resource_id text not null,
  payload jsonb not null default '{}'::jsonb,
  state text not null default 'pending' check (state in ('pending', 'processing', 'completed', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint api_outbox_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);
create index if not exists api_outbox_pending_idx
  on public.api_outbox_events(available_at, created_at) where state in ('pending', 'failed');

create table if not exists public.api_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  webhook_id uuid not null references public.api_webhooks(id) on delete cascade,
  outbox_event_id uuid references public.api_outbox_events(id) on delete set null,
  event_type text not null,
  state text not null default 'pending' check (state in ('pending', 'processing', 'succeeded', 'failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  last_status_code integer,
  last_error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint api_webhook_deliveries_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);
create index if not exists api_webhook_deliveries_owner_created_idx
  on public.api_webhook_deliveries(owner_user_id, created_at desc);
create index if not exists api_webhook_deliveries_retry_idx
  on public.api_webhook_deliveries(next_attempt_at) where state in ('pending', 'failed');

create table if not exists public.api_webhook_attempts (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.api_webhook_deliveries(id) on delete cascade,
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  attempt_number integer not null check (attempt_number > 0),
  status_code integer,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  response_summary jsonb not null default '{}'::jsonb,
  error_summary text,
  created_at timestamptz not null default now(),
  constraint api_webhook_attempts_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade,
  unique (delivery_id, attempt_number)
);
create index if not exists api_webhook_attempts_owner_created_idx
  on public.api_webhook_attempts(owner_user_id, created_at desc);

create table if not exists public.api_rate_limit_buckets (
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  api_key_id uuid not null references public.api_keys(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (api_key_id, window_start),
  constraint api_rate_limit_workspace_owner_fk
    foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);

-- A workspace exists for each current Dafter account. New accounts are provisioned
-- lazily by the authenticated API settings endpoint.
insert into public.api_workspaces (owner_user_id)
select p.id from public.profiles p
on conflict (owner_user_id) do nothing;

-- Enforce RLS on every API-owned table. Direct browser writes to privileged tables
-- are intentionally unavailable; server routes use the service-role client.
alter table public.api_workspaces enable row level security;
alter table public.api_keys enable row level security;
alter table public.api_request_logs enable row level security;
alter table public.api_idempotency_keys enable row level security;
alter table public.api_audit_logs enable row level security;
alter table public.api_webhooks enable row level security;
alter table public.api_webhook_secrets enable row level security;
alter table public.api_outbox_events enable row level security;
alter table public.api_webhook_deliveries enable row level security;
alter table public.api_webhook_attempts enable row level security;
alter table public.api_rate_limit_buckets enable row level security;

drop policy if exists api_workspaces_owner_select on public.api_workspaces;
create policy api_workspaces_owner_select on public.api_workspaces
  for select to authenticated using (owner_user_id = auth.uid());
drop policy if exists api_request_logs_owner_select on public.api_request_logs;
create policy api_request_logs_owner_select on public.api_request_logs
  for select to authenticated using (owner_user_id = auth.uid());
drop policy if exists api_audit_logs_owner_select on public.api_audit_logs;
create policy api_audit_logs_owner_select on public.api_audit_logs
  for select to authenticated using (owner_user_id = auth.uid());
drop policy if exists api_webhooks_owner_select on public.api_webhooks;
create policy api_webhooks_owner_select on public.api_webhooks
  for select to authenticated using (owner_user_id = auth.uid());
drop policy if exists api_webhook_deliveries_owner_select on public.api_webhook_deliveries;
create policy api_webhook_deliveries_owner_select on public.api_webhook_deliveries
  for select to authenticated using (owner_user_id = auth.uid());
drop policy if exists api_webhook_attempts_owner_select on public.api_webhook_attempts;
create policy api_webhook_attempts_owner_select on public.api_webhook_attempts
  for select to authenticated using (owner_user_id = auth.uid());

revoke all on public.api_workspaces, public.api_keys, public.api_request_logs,
  public.api_idempotency_keys, public.api_audit_logs, public.api_webhooks,
  public.api_webhook_secrets, public.api_outbox_events, public.api_webhook_deliveries,
  public.api_webhook_attempts, public.api_rate_limit_buckets from public, anon, authenticated;
grant select on public.api_workspaces, public.api_request_logs, public.api_audit_logs,
  public.api_webhooks, public.api_webhook_deliveries, public.api_webhook_attempts to authenticated;
grant all on public.api_workspaces, public.api_keys, public.api_request_logs,
  public.api_idempotency_keys, public.api_audit_logs, public.api_webhooks,
  public.api_webhook_secrets, public.api_outbox_events, public.api_webhook_deliveries,
  public.api_webhook_attempts, public.api_rate_limit_buckets to service_role;

create or replace function public.dafter_api_take_rate_limit(
  p_workspace_id uuid,
  p_owner_user_id uuid,
  p_api_key_id uuid
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window timestamptz := date_trunc('minute', clock_timestamp());
  v_count integer;
begin
  if not exists (
    select 1 from public.api_workspaces w
    join public.api_keys k on k.workspace_id = w.id and k.owner_user_id = w.owner_user_id
    where w.id = p_workspace_id and w.owner_user_id = p_owner_user_id
      and w.api_enabled and k.id = p_api_key_id and k.revoked_at is null
      and (k.expires_at is null or k.expires_at > now())
  ) then
    raise exception 'api_key_not_authorized';
  end if;

  insert into public.api_rate_limit_buckets as bucket (
    workspace_id, owner_user_id, api_key_id, window_start, request_count
  ) values (p_workspace_id, p_owner_user_id, p_api_key_id, v_window, 1)
  on conflict (api_key_id, window_start)
  do update set request_count = bucket.request_count + 1
  returning request_count into v_count;

  delete from public.api_rate_limit_buckets
  where api_key_id = p_api_key_id and window_start < now() - interval '5 minutes';
  return v_count <= 120;
end;
$$;

create or replace function public.dafter_api_create_order(
  p_workspace_id uuid,
  p_owner_user_id uuid,
  p_api_key_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_workspace public.api_workspaces%rowtype;
  v_key public.api_keys%rowtype;
  v_idem public.api_idempotency_keys%rowtype;
  v_order_id uuid;
  v_internal_key text;
  v_order jsonb;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
     or p_idempotency_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'invalid_idempotency_key';
  end if;
  if p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_request_hash';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
     or jsonb_typeof(p_payload->'items') is distinct from 'array' then
    raise exception 'invalid_order_payload';
  end if;

  select * into v_workspace from public.api_workspaces
  where id = p_workspace_id and owner_user_id = p_owner_user_id;
  if not found or not v_workspace.api_enabled then
    raise exception 'api_workspace_disabled';
  end if;
  select * into v_key from public.api_keys
  where id = p_api_key_id and workspace_id = p_workspace_id
    and owner_user_id = p_owner_user_id and revoked_at is null
    and (expires_at is null or expires_at > now());
  if not found or not (v_key.scopes ? 'orders.write') then
    raise exception 'api_key_not_authorized';
  end if;

  insert into public.api_idempotency_keys as idem (
    workspace_id, owner_user_id, api_key_id, idempotency_key, request_hash
  ) values (p_workspace_id, p_owner_user_id, p_api_key_id, p_idempotency_key, p_request_hash)
  on conflict (workspace_id, api_key_id, idempotency_key)
  do update set
    request_hash = excluded.request_hash,
    operation_token = gen_random_uuid(),
    state = 'processing', response = null, response_status = null,
    updated_at = now(), expires_at = now() + interval '24 hours'
  where idem.expires_at <= now();

  select * into v_idem from public.api_idempotency_keys
  where workspace_id = p_workspace_id and api_key_id = p_api_key_id
    and idempotency_key = p_idempotency_key
  for update;
  if v_idem.request_hash <> p_request_hash then
    raise exception 'idempotency_conflict';
  end if;
  if v_idem.state = 'completed' then
    return jsonb_build_object('status', 200, 'data', v_idem.response);
  end if;
  if v_idem.state <> 'processing' then
    raise exception 'idempotency_in_progress';
  end if;

  -- The existing Dafter order RPC requires auth.uid(); bind it transaction-locally
  -- to the already-validated owner, then invoke the canonical business logic.
  perform set_config('request.jwt.claim.sub', p_owner_user_id::text, true);
  v_internal_key := 'api:' || p_api_key_id::text || ':' || v_idem.operation_token::text;
  v_order_id := public.dafter_create_order(
    nullif(p_payload->>'beneficiary_id', '')::uuid,
    nullif(p_payload->>'zone_id', '')::uuid,
    p_payload->'items',
    v_internal_key,
    nullif(p_payload->>'address', ''),
    nullif(p_payload->>'notes', ''),
    nullif(p_payload->>'customer_name', ''),
    nullif(p_payload->>'customer_phone', '')
  );

  select jsonb_build_object(
    'id', o.id,
    'order_no', o.order_no,
    'beneficiary_id', o.beneficiary_id,
    'zone_id', o.zone_id,
    'agent_id', o.agent_id,
    'status', o.status,
    'settlement_status', o.settlement_status,
    'is_postponed', o.is_postponed,
    'postponed_until', o.postponed_until,
    'address', o.address,
    'notes', o.notes,
    'total_amount', o.total_amount,
    'occurred_at', o.occurred_at,
    'created_at', o.created_at,
    'updated_at', o.updated_at,
    'return_state', o.return_state,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'product_id', i.product_id, 'variant_id', i.variant_id,
        'quantity', i.quantity, 'unit_price', i.unit_price, 'unit_cost', i.unit_cost,
        'total_price', i.total_price, 'notes', i.notes
      ) order by i.created_at, i.id)
      from public.order_items i where i.order_id = o.id and i.user_id = p_owner_user_id
    ), '[]'::jsonb)
  ) into v_order
  from public.orders o
  where o.id = v_order_id and o.user_id = p_owner_user_id;
  if v_order is null then
    raise exception 'created_order_not_found';
  end if;

  update public.api_idempotency_keys
  set state = 'completed', response = v_order, response_status = 201,
      updated_at = now(), expires_at = now() + interval '24 hours'
  where id = v_idem.id;
  return jsonb_build_object('status', 201, 'data', v_order);
end;
$$;

revoke all on function public.dafter_api_take_rate_limit(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.dafter_api_create_order(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.dafter_api_take_rate_limit(uuid, uuid, uuid) to service_role;
grant execute on function public.dafter_api_create_order(uuid, uuid, uuid, text, text, jsonb) to service_role;
