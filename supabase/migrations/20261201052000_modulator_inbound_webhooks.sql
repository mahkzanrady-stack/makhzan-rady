-- Modulator -> Dafter inbound webhook integration.
-- Secrets are encrypted by the application; this migration never stores plaintext secrets.

alter table public.orders
  add column if not exists source_system text,
  add column if not exists source_order_id text;

create unique index if not exists orders_source_identity_idx
  on public.orders(user_id, source_system, source_order_id)
  where source_system is not null and source_order_id is not null;

create table if not exists public.api_inbound_integrations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.api_workspaces(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null default 'modulator' check (provider in ('modulator')),
  name text not null check (char_length(name) between 1 and 100),
  secret_ciphertext text not null,
  key_version text not null default 'v1',
  is_active boolean not null default true,
  accepted_events text[] not null default array['order.created','order.updated'],
  last_received_at timestamptz,
  success_count bigint not null default 0 check (success_count >= 0),
  failure_count bigint not null default 0 check (failure_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider),
  foreign key (workspace_id, owner_user_id)
    references public.api_workspaces(id, owner_user_id) on delete cascade
);
create index if not exists api_inbound_integrations_owner_idx
  on public.api_inbound_integrations(owner_user_id, created_at desc);

create table if not exists public.api_inbound_events (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null references public.api_inbound_integrations(id) on delete cascade,
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 200),
  event_type text not null check (event_type in ('order.created','order.updated')),
  source_order_id text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'received' check (status in ('received','processed','ignored','failed')),
  error_code text,
  error_message text,
  target_order_id uuid references public.orders(id) on delete set null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (integration_id, provider_event_id)
);
create index if not exists api_inbound_events_integration_idx
  on public.api_inbound_events(integration_id, received_at desc);

create table if not exists public.external_entity_mappings (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null default 'modulator',
  entity_type text not null check (entity_type in ('product','zone','beneficiary','order')),
  external_id text not null,
  local_id uuid not null,
  created_at timestamptz not null default now(),
  unique (owner_user_id, provider, entity_type, external_id)
);
create index if not exists external_entity_mappings_lookup_idx
  on public.external_entity_mappings(owner_user_id, provider, entity_type, external_id);

alter table public.api_inbound_integrations enable row level security;
alter table public.api_inbound_events enable row level security;
alter table public.external_entity_mappings enable row level security;
create policy "own inbound integrations" on public.api_inbound_integrations
  for all to authenticated using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid());
create policy "own inbound events" on public.api_inbound_events
  for select to authenticated using (
    exists (select 1 from public.api_inbound_integrations i
            where i.id = integration_id and i.owner_user_id = auth.uid())
  );
create policy "own external mappings" on public.external_entity_mappings
  for all to authenticated using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid());
grant all on public.api_inbound_integrations, public.api_inbound_events, public.external_entity_mappings to service_role;
grant select, insert, update, delete on public.api_inbound_integrations to authenticated;
grant select on public.api_inbound_events to authenticated;
grant select, insert, update, delete on public.external_entity_mappings to authenticated;

create or replace function public.dafter_inbound_create_order(
  p_owner_user_id uuid, p_source_order_id text, p_payload jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_data jsonb := coalesce(p_payload->'data', p_payload);
  v_customer jsonb := coalesce(v_data->'customer', '{}'::jsonb);
  v_zone jsonb := coalesce(v_data->'zone', '{}'::jsonb);
  v_item jsonb; v_items jsonb := '[]'::jsonb; v_item_id uuid;
  v_product_id uuid; v_zone_id uuid; v_beneficiary_id uuid; v_order_id uuid;
  v_external_id text; v_name text; v_phone text; v_count integer;
  v_key text := 'modulator:' || p_source_order_id;
begin
  if p_owner_user_id is null or coalesce(trim(p_source_order_id), '') = '' then raise exception 'invalid_source_identity'; end if;
  select id into v_order_id from public.orders
    where user_id = p_owner_user_id and source_system = 'modulator' and source_order_id = p_source_order_id;
  if found then return v_order_id; end if;
  perform set_config('request.jwt.claim.sub', p_owner_user_id::text, true);

  v_external_id := nullif(v_zone->>'source_zone_id', '');
  if v_external_id is not null then
    select local_id into v_zone_id from public.external_entity_mappings
      where owner_user_id = p_owner_user_id and provider = 'modulator' and entity_type = 'zone' and external_id = v_external_id;
  end if;
  if v_zone_id is null and (v_zone->>'id') ~* '^[0-9a-f-]{36}$' then
    select id into v_zone_id from public.delivery_zones where id = (v_zone->>'id')::uuid and user_id = p_owner_user_id and is_active;
  end if;
  if v_zone_id is null then
    v_name := nullif(trim(v_zone->>'name'), '');
    if v_name is null then raise exception 'zone_mapping_required'; end if;
    select count(*), min(id) into v_count, v_zone_id from public.delivery_zones
      where user_id = p_owner_user_id and is_active and lower(trim(name)) = lower(v_name);
    if v_count <> 1 then raise exception 'zone_mapping_required'; end if;
  end if;

  v_external_id := nullif(v_customer->>'source_customer_id', '');
  if v_external_id is not null then
    select local_id into v_beneficiary_id from public.external_entity_mappings
      where owner_user_id = p_owner_user_id and provider = 'modulator' and entity_type = 'beneficiary' and external_id = v_external_id;
  end if;
  v_phone := nullif(trim(v_customer->>'phone'), '');
  if v_beneficiary_id is null and v_phone is not null then
    select id into v_beneficiary_id from public.beneficiaries where user_id = p_owner_user_id and phone = v_phone order by created_at limit 1;
  end if;
  if v_beneficiary_id is null then
    v_name := nullif(trim(v_customer->>'name'), '');
    if v_name is null then raise exception 'customer_required'; end if;
    insert into public.beneficiaries(user_id, name, phone, kind)
      values (p_owner_user_id, v_name, v_phone, 'other') returning id into v_beneficiary_id;
  end if;

  if jsonb_typeof(v_data->'items') <> 'array' or jsonb_array_length(v_data->'items') = 0 then raise exception 'items_required'; end if;
  for v_item in select * from jsonb_array_elements(v_data->'items') loop
    v_external_id := coalesce(nullif(v_item->>'source_product_id',''), nullif(v_item->>'product_id',''));
    v_product_id := null;
    if v_external_id is not null then
      select local_id into v_product_id from public.external_entity_mappings
        where owner_user_id = p_owner_user_id and provider = 'modulator' and entity_type = 'product' and external_id = v_external_id;
    end if;
    if v_product_id is null and v_external_id ~* '^[0-9a-f-]{36}$' then
      select id into v_product_id from public.products where id = v_external_id::uuid and user_id = p_owner_user_id and is_active;
    end if;
    if v_product_id is null then
      v_name := nullif(trim(v_item->>'name'), '');
      if v_name is not null then
        select count(*), min(id) into v_count, v_product_id from public.products
          where user_id = p_owner_user_id and is_active and lower(trim(name)) = lower(v_name);
      end if;
    end if;
    if v_product_id is null or v_count is not null and v_count <> 1 then raise exception 'product_mapping_required'; end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id, 'variant_id', nullif(v_item->>'variant_id',''),
      'quantity', (v_item->>'quantity')::numeric, 'unit_price', (v_item->>'unit_price')::numeric,
      'notes', nullif(v_item->>'notes','')));
  end loop;
  v_order_id := public.dafter_create_order(v_beneficiary_id, v_zone_id, v_items, v_key,
    nullif(v_customer->>'address',''), nullif(v_data->>'notes',''), null, null);
  update public.orders set source_system = 'modulator', source_order_id = p_source_order_id where id = v_order_id;
  return v_order_id;
exception when unique_violation then
  select id into v_order_id from public.orders
    where user_id = p_owner_user_id and source_system = 'modulator' and source_order_id = p_source_order_id;
  if v_order_id is null then raise; end if;
  return v_order_id;
end $$;

create or replace function public.dafter_inbound_cancel_order(
  p_owner_user_id uuid, p_source_order_id text
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where user_id = p_owner_user_id
    and source_system = 'modulator' and source_order_id = p_source_order_id for update;
  if not found then raise exception 'source_order_not_found'; end if;
  if v_order.status = 'cancelled' then return v_order.id; end if;
  if v_order.status not in ('new','postponed','assigned') then raise exception 'order_cannot_be_cancelled'; end if;
  update public.orders set status = 'cancelled' where id = v_order.id;
  return v_order.id;
end $$;
revoke all on function public.dafter_inbound_create_order(uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.dafter_inbound_cancel_order(uuid,text) from public, anon, authenticated;
grant execute on function public.dafter_inbound_create_order(uuid,text,jsonb) to service_role;
grant execute on function public.dafter_inbound_cancel_order(uuid,text) to service_role;
