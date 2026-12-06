-- Dafter <-> Modrator order synchronization foundation.
-- Existing order_items.unit_cost is the canonical wholesale/cost-price column.

alter table public.beneficiaries
  add column if not exists alternate_phone text,
  add column if not exists city text,
  add column if not exists landmark text;

alter table public.orders
  add column if not exists merchant_id uuid references public.beneficiaries(id) on delete set null,
  add column if not exists modrator_order_id text,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists shipping_cost numeric not null default 0;

alter table public.orders
  add constraint orders_shipping_cost_nonnegative
  check (shipping_cost >= 0)
  not valid;

create unique index if not exists idx_orders_user_modrator_order_id
  on public.orders(user_id, modrator_order_id)
  where modrator_order_id is not null;

create index if not exists idx_orders_merchant_id on public.orders(merchant_id);

create table if not exists public.integration_outbox_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider = 'modrator'),
  event_type text not null,
  aggregate_type text not null default 'order',
  aggregate_id uuid not null references public.orders(id) on delete cascade,
  idempotency_key text not null unique,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'delivered', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists integration_outbox_ready_idx
  on public.integration_outbox_events(provider, status, next_attempt_at)
  where status in ('pending', 'failed');
create index if not exists integration_outbox_order_idx
  on public.integration_outbox_events(aggregate_id, created_at desc);

alter table public.integration_outbox_events enable row level security;
revoke all on public.integration_outbox_events from public, anon, authenticated;
grant all on public.integration_outbox_events to service_role;

comment on column public.order_items.unit_cost is
  'Wholesale/cost price per unit; used as the integration cost_price field.';
comment on column public.orders.modrator_order_id is
  'Stable external order identifier supplied by Modrator.';
comment on column public.orders.merchant_id is
  'Internal Dafter beneficiary with kind=supplier.';
