-- Dafter Public API webhook outbox, retry queue and database event source.
-- This migration was previously applied to Supabase but was missing from Git.
-- Statements are idempotent so a local reset can rebuild the same schema.

alter table public.api_outbox_events
  add column if not exists locked_at timestamptz;

alter table public.api_webhook_deliveries
  add column if not exists claimed_at timestamptz,
  add column if not exists retry_generation integer not null default 0;

alter table public.api_webhook_attempts
  add column if not exists retry_generation integer not null default 0;

alter table public.api_webhook_deliveries
  drop constraint if exists api_webhook_deliveries_retry_generation_check;
alter table public.api_webhook_deliveries
  add constraint api_webhook_deliveries_retry_generation_check
  check (retry_generation >= 0);
alter table public.api_webhook_attempts
  drop constraint if exists api_webhook_attempts_retry_generation_check;
alter table public.api_webhook_attempts
  add constraint api_webhook_attempts_retry_generation_check
  check (retry_generation >= 0);

-- Retry generations allow a manually retried delivery to start its attempt counter again.
alter table public.api_webhook_attempts
  drop constraint if exists api_webhook_attempts_delivery_id_attempt_number_key;
drop index if exists public.api_webhook_attempts_delivery_generation_attempt_key;
create unique index if not exists api_webhook_attempts_delivery_generation_attempt_key
  on public.api_webhook_attempts(delivery_id, retry_generation, attempt_number);
create unique index if not exists api_webhook_deliveries_event_once_idx
  on public.api_webhook_deliveries(webhook_id, outbox_event_id)
  where outbox_event_id is not null;
create index if not exists api_webhook_deliveries_claim_idx
  on public.api_webhook_deliveries(next_attempt_at, created_at)
  where state in ('pending', 'failed', 'processing');

create or replace function public.dafter_api_create_webhook(
  p_id uuid,
  p_workspace_id uuid,
  p_owner_user_id uuid,
  p_name text,
  p_endpoint_url text,
  p_events text[],
  p_secret_ciphertext text
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if p_name is null or char_length(trim(p_name)) not between 1 and 100
     or p_endpoint_url is null or char_length(p_endpoint_url) > 2048
     or p_secret_ciphertext is null or char_length(p_secret_ciphertext) > 2048
     or coalesce(array_length(p_events, 1), 0) < 1
     or exists (
       select 1 from unnest(p_events) as event_name(value)
       where value not in ('order.created', 'order.updated')
     ) then
    raise exception 'invalid_webhook';
  end if;
  if not exists (
    select 1 from public.api_workspaces w
    where w.id = p_workspace_id and w.owner_user_id = p_owner_user_id
  ) then
    raise exception 'webhook_workspace_not_found';
  end if;

  insert into public.api_webhooks (id, workspace_id, owner_user_id, name, endpoint_url, events)
  values (v_id, p_workspace_id, p_owner_user_id, trim(p_name), p_endpoint_url, p_events);
  insert into public.api_webhook_secrets (webhook_id, secret_ciphertext, key_version)
  values (v_id, p_secret_ciphertext, 'v1');
  return v_id;
end;
$$;

create or replace function public.dafter_api_expand_outbox(p_limit integer default 100)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.api_outbox_events%rowtype;
  v_expanded integer := 0;
begin
  for v_event in
    select * from public.api_outbox_events
    where state = 'pending' and available_at <= now()
    order by created_at, id
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  loop
    insert into public.api_webhook_deliveries (
      workspace_id, owner_user_id, webhook_id, outbox_event_id, event_type
    )
    select v_event.workspace_id, v_event.owner_user_id, w.id, v_event.id, v_event.event_type
    from public.api_webhooks w
    where w.workspace_id = v_event.workspace_id
      and w.owner_user_id = v_event.owner_user_id
      and w.is_active
      and w.created_at <= v_event.created_at
      and w.events @> array[v_event.event_type]
    on conflict (webhook_id, outbox_event_id) where outbox_event_id is not null do nothing;

    update public.api_outbox_events
    set state = 'completed', processed_at = now(), locked_at = null
    where id = v_event.id and workspace_id = v_event.workspace_id
      and owner_user_id = v_event.owner_user_id;
    v_expanded := v_expanded + 1;
  end loop;
  return v_expanded;
end;
$$;

create or replace function public.dafter_api_claim_webhook_deliveries(p_limit integer default 50)
returns table (
  delivery_id uuid,
  workspace_id uuid,
  owner_user_id uuid,
  webhook_id uuid,
  endpoint_url text,
  event_type text,
  event_payload jsonb,
  secret_ciphertext text,
  attempt_number integer,
  retry_generation integer,
  event_created_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.api_webhook_deliveries
  set state = 'failed', completed_at = now(), claimed_at = null,
      last_error = 'delivery_attempt_timed_out'
  where state = 'processing' and claimed_at < now() - interval '5 minutes'
    and attempt_count >= 8;

  return query
  with candidates as (
    select d.id
    from public.api_webhook_deliveries d
    join public.api_webhooks w on w.id = d.webhook_id
      and w.workspace_id = d.workspace_id and w.owner_user_id = d.owner_user_id and w.is_active
    join public.api_webhook_secrets s on s.webhook_id = d.webhook_id
    join public.api_outbox_events o on o.id = d.outbox_event_id
      and o.workspace_id = d.workspace_id and o.owner_user_id = d.owner_user_id
    where (
      (d.state in ('pending', 'failed') and d.next_attempt_at <= now() and d.attempt_count < 8)
      or (d.state = 'processing' and d.claimed_at < now() - interval '5 minutes'
        and d.attempt_count < 8)
    )
    order by d.next_attempt_at, d.created_at, d.id
    for update of d skip locked
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ), claimed as (
    update public.api_webhook_deliveries d
    set state = 'processing', attempt_count = d.attempt_count + 1, claimed_at = now()
    from candidates c
    where d.id = c.id
    returning d.id, d.workspace_id, d.owner_user_id, d.webhook_id,
      d.outbox_event_id, d.attempt_count, d.retry_generation
  )
  select c.id, c.workspace_id, c.owner_user_id, c.webhook_id, w.endpoint_url,
    o.event_type, o.payload, s.secret_ciphertext, c.attempt_count,
    c.retry_generation, o.created_at
  from claimed c
  join public.api_webhooks w on w.id = c.webhook_id
    and w.workspace_id = c.workspace_id and w.owner_user_id = c.owner_user_id and w.is_active
  join public.api_webhook_secrets s on s.webhook_id = c.webhook_id
  join public.api_outbox_events o on o.id = c.outbox_event_id
    and o.workspace_id = c.workspace_id and o.owner_user_id = c.owner_user_id;
end;
$$;

create or replace function public.dafter_api_finish_webhook_delivery(
  p_delivery_id uuid,
  p_attempt_number integer,
  p_retry_generation integer,
  p_succeeded boolean,
  p_status_code integer,
  p_duration_ms integer,
  p_error_summary text,
  p_response_summary jsonb,
  p_retry_after_seconds integer default 60
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_delivery public.api_webhook_deliveries%rowtype;
begin
  select * into v_delivery
  from public.api_webhook_deliveries
  where id = p_delivery_id and state = 'processing'
    and attempt_count = p_attempt_number and retry_generation = p_retry_generation
  for update;
  if not found then
    return false;
  end if;
  if p_attempt_number < 1 or p_attempt_number > 8
     or p_retry_after_seconds < 0 or p_retry_after_seconds > 86400
     or (p_status_code is not null and p_status_code not between 100 and 599) then
    raise exception 'invalid_delivery_result';
  end if;

  insert into public.api_webhook_attempts (
    delivery_id, workspace_id, owner_user_id, attempt_number, retry_generation,
    status_code, duration_ms, response_summary, error_summary
  ) values (
    v_delivery.id, v_delivery.workspace_id, v_delivery.owner_user_id,
    p_attempt_number, p_retry_generation, p_status_code,
    greatest(0, coalesce(p_duration_ms, 0)), coalesce(p_response_summary, '{}'::jsonb),
    left(p_error_summary, 500)
  );

  update public.api_webhook_deliveries
  set state = case when p_succeeded then 'succeeded' else 'failed' end,
      last_status_code = p_status_code,
      last_error = case when p_succeeded then null else left(p_error_summary, 500) end,
      next_attempt_at = case when p_succeeded then next_attempt_at
        else now() + make_interval(secs => p_retry_after_seconds) end,
      completed_at = case when p_succeeded or p_attempt_number >= 8 then now() else null end,
      claimed_at = null
  where id = v_delivery.id;
  return true;
end;
$$;

create or replace function public.dafter_api_retry_webhook_delivery(
  p_owner_user_id uuid,
  p_delivery_id uuid
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  update public.api_webhook_deliveries d
  set state = 'pending', attempt_count = 0, retry_generation = retry_generation + 1,
      next_attempt_at = now(), completed_at = null, claimed_at = null,
      last_status_code = null, last_error = null
  where d.id = p_delivery_id and d.owner_user_id = p_owner_user_id
    and d.state = 'failed'
    and exists (
      select 1 from public.api_workspaces w
      where w.id = d.workspace_id and w.owner_user_id = p_owner_user_id
    );
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

create or replace function public.dafter_api_enqueue_order_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_workspace public.api_workspaces%rowtype;
  v_event_type text;
begin
  if tg_op = 'INSERT' then
    v_event_type := 'order.created';
  elsif old.status is distinct from new.status
     or old.settlement_status is distinct from new.settlement_status
     or old.return_state is distinct from new.return_state then
    v_event_type := 'order.updated';
  else
    return new;
  end if;

  select * into v_workspace
  from public.api_workspaces
  where owner_user_id = new.user_id;
  if not found then
    return new;
  end if;

  insert into public.api_outbox_events (
    workspace_id, owner_user_id, event_type, resource_type, resource_id, payload
  ) values (
    v_workspace.id,
    new.user_id,
    v_event_type,
    'order',
    new.id::text,
    jsonb_build_object(
      'id', new.id,
      'order_no', new.order_no,
      'beneficiary_id', new.beneficiary_id,
      'zone_id', new.zone_id,
      'agent_id', new.agent_id,
      'status', new.status,
      'settlement_status', new.settlement_status,
      'return_state', new.return_state,
      'total_amount', new.total_amount,
      'occurred_at', new.occurred_at,
      'created_at', new.created_at,
      'updated_at', new.updated_at
    )
  );
  return new;
end;
$$;

drop trigger if exists dafter_api_orders_outbox on public.orders;
create trigger dafter_api_orders_outbox
after insert or update of status, settlement_status, return_state on public.orders
for each row execute function public.dafter_api_enqueue_order_event();

revoke all on function public.dafter_api_create_webhook(uuid, uuid, uuid, text, text, text[], text) from public, anon, authenticated;
revoke all on function public.dafter_api_expand_outbox(integer) from public, anon, authenticated;
revoke all on function public.dafter_api_claim_webhook_deliveries(integer) from public, anon, authenticated;
revoke all on function public.dafter_api_finish_webhook_delivery(uuid, integer, integer, boolean, integer, integer, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.dafter_api_retry_webhook_delivery(uuid, uuid) from public, anon, authenticated;
revoke all on function public.dafter_api_enqueue_order_event() from public, anon, authenticated;
grant execute on function public.dafter_api_create_webhook(uuid, uuid, uuid, text, text, text[], text) to service_role;
grant execute on function public.dafter_api_expand_outbox(integer) to service_role;
grant execute on function public.dafter_api_claim_webhook_deliveries(integer) to service_role;
grant execute on function public.dafter_api_finish_webhook_delivery(uuid, integer, integer, boolean, integer, integer, text, jsonb, integer) to service_role;
grant execute on function public.dafter_api_retry_webhook_delivery(uuid, uuid) to service_role;
