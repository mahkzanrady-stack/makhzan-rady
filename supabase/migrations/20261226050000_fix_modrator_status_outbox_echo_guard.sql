create or replace function public.enqueue_modrator_order_status_event()
returns trigger
language plpgsql
SECURITY DEFINER
SET search_path = public
as $$
declare
  v_collected numeric := 0;
  v_status text;
  v_mapped_status text;
  v_items jsonb;
  v_payload jsonb;
begin
  if new.modrator_order_id is null then return new; end if;
  if coalesce(current_setting('dafter.integration_origin', true), '') = 'modrator' then return new; end if;
  if tg_op <> 'UPDATE' or (old.status is not distinct from new.status and old.return_state is not distinct from new.return_state) then return new; end if;
  select coalesce(sum(odi.value), 0) into v_collected
  from public.order_delivery_items odi
  join public.order_deliveries od on od.id = odi.delivery_id
  where od.order_id = new.id;
  v_status := case
    when new.return_state = 'pending_full' then 'returned_full'
    when new.return_state = 'pending_partial' then 'returned_partial'
    else new.status::text
  end;
  v_mapped_status := case v_status
    when 'assigned' then 'in_delivery'
    when 'delivered' then 'delivered'
    when 'returned_partial' then 'partially_delivered'
    when 'returned_full' then 'returned'
    when 'cancelled' then 'cancelled'
    else null
  end;
  if v_mapped_status is null then
    return new;
  end if;
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'modrator_product_id', coalesce(nullif(btrim(p.modrator_product_id), ''), p.id::text),
        'name', p.name
      )
      order by oi.created_at, oi.id
    ),
    '[]'::jsonb
  ) into v_items
  from public.order_items oi
  join public.products p on p.id = oi.product_id
  where oi.order_id = new.id
    and oi.user_id = new.user_id;
  v_payload := jsonb_build_object(
    'event_type', 'order.status_changed',
    'modrator_order_id', new.modrator_order_id,
    'status', v_mapped_status,
    'dafter_status', v_status,
    'shipping_fee', case when coalesce(new.shipping_cost_confirmed, false) then new.shipping_cost else null end,
    'shipping_cost_confirmed', coalesce(new.shipping_cost_confirmed, false),
    'items', v_items,
    'collected_amount', v_collected,
    'occurred_at', coalesce(new.updated_at, now())
  );
  insert into public.integration_outbox_events
    (user_id, provider, event_type, aggregate_id, idempotency_key, payload)
  values
    (new.user_id, 'modrator', 'order.status_changed', new.id,
     'order-status:' || new.id::text || ':' || coalesce(new.updated_at, now())::text,
     v_payload)
  on conflict (idempotency_key) do nothing;
  return new;
end;
$$;

REVOKE ALL ON FUNCTION public.enqueue_modrator_order_status_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_modrator_order_status_event() TO service_role;

NOTIFY pgrst, 'reload schema';
