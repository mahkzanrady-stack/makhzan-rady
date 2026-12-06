-- Complete Dafter <-> Modrator bidirectional order synchronization.
-- Safe to apply more than once.

alter table public.product_variants
  add column if not exists purchase_price numeric not null default 0;
alter table public.product_variants
  add constraint product_variants_purchase_price_nonnegative
  check (purchase_price >= 0) not valid;

-- Keep outbound events atomic with internal order status changes. Inbound changes
-- set metadata.source=modrator and are therefore suppressed by this trigger.
create or replace function public.enqueue_modrator_order_status_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_collected numeric := 0;
  v_status text;
  v_payload jsonb;
begin
  if new.modrator_order_id is null then
    return new;
  end if;
  if coalesce(new.metadata->>'source', '') = 'modrator' then
    return new;
  end if;
  if tg_op <> 'UPDATE' or (old.status is not distinct from new.status and old.return_state is not distinct from new.return_state) then
    return new;
  end if;

  select coalesce(sum(odi.value), 0)
    into v_collected
  from public.order_delivery_items odi
  join public.order_deliveries od on od.id = odi.delivery_id
  where od.order_id = new.id;

  v_status := case
    when new.return_state = 'pending_full' then 'returned_full'
    when new.return_state = 'pending_partial' then 'returned_partial'
    else new.status::text
  end;
  v_payload := jsonb_build_object(
    'event_type', 'order.status_changed',
    'modrator_order_id', new.modrator_order_id,
    'status', case v_status
      when 'assigned' then 'in_delivery'
      when 'delivered' then 'delivered'
      when 'returned_full' then 'returned'
      when 'returned_partial' then 'partially_delivered'
      when 'cancelled' then 'cancelled'
      else v_status
    end,
    'dafter_status', v_status,
    'collected_amount', v_collected,
    'occurred_at', coalesce(new.updated_at, now())
  );

  insert into public.integration_outbox_events (
    user_id, provider, event_type, aggregate_id, idempotency_key, payload
  ) values (
    new.user_id,
    'modrator',
    'order.status_changed',
    new.id,
    'order-status:' || new.id::text || ':' || coalesce(new.updated_at, now())::text,
    v_payload
  ) on conflict (idempotency_key) do nothing;
  return new;
end;
$$;

drop trigger if exists orders_modrator_status_outbox on public.orders;
create trigger orders_modrator_status_outbox
after update of status, return_state on public.orders
for each row execute function public.enqueue_modrator_order_status_event();

comment on column public.product_variants.purchase_price is
  'Cost price per variant, used for inbound orders and inventory costing.';
