-- Unified SQL Editor script for Dafter <-> Modrator sync.
-- Add the manual-order fields required by the Dafter <-> Modrator workflow.
-- Keep the existing 8-argument RPC as a compatibility wrapper for older clients.

CREATE OR REPLACE FUNCTION public.dafter_create_order(
  p_beneficiary_id uuid,
  p_zone_id uuid,
  p_items jsonb,
  p_idempotency_key text,
  p_address text,
  p_notes text,
  p_customer_name text,
  p_customer_phone text,
  p_alternate_phone text,
  p_city text,
  p_landmark text,
  p_merchant_id uuid,
  p_shipping_cost numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_id uuid;
  v_item jsonb;
  v_prod public.products%ROWTYPE;
  v_qty numeric;
  v_price numeric;
  v_cost numeric;
  v_total numeric := 0;
  v_shipping numeric := COALESCE(p_shipping_cost, 0);
  v_var uuid;
  v_ben uuid := p_beneficiary_id;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key), '') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;

  SELECT id INTO v_id
  FROM public.orders
  WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;

  IF v_shipping < 0 THEN RAISE EXCEPTION 'تكلفة الشحن لا تكون سالبة'; END IF;

  IF v_ben IS NULL THEN
    IF COALESCE(trim(p_customer_name), '') = '' THEN RAISE EXCEPTION 'اسم العميل مطلوب'; END IF;
  ELSE
    PERFORM 1 FROM public.beneficiaries WHERE id = v_ben AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'المستفيد غير صحيح'; END IF;
  END IF;

  IF p_merchant_id IS NOT NULL THEN
    PERFORM 1
    FROM public.beneficiaries
    WHERE id = p_merchant_id AND user_id = v_user AND kind = 'supplier' AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'التاجر غير صحيح'; END IF;
  END IF;

  PERFORM 1 FROM public.delivery_zones WHERE id = p_zone_id AND user_id = v_user AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'منطقة التوصيل غير صحيحة'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'الطلب لازم يحتوي على منتج واحد على الأقل';
  END IF;

  IF v_ben IS NULL THEN
    INSERT INTO public.beneficiaries (
      user_id, name, kind, phone, alternate_phone, city, landmark, is_active, notes
    )
    VALUES (
      v_user,
      trim(p_customer_name),
      'customer',
      NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
      NULLIF(trim(COALESCE(p_alternate_phone, '')), ''),
      NULLIF(trim(COALESCE(p_city, '')), ''),
      NULLIF(trim(COALESCE(p_landmark, '')), ''),
      true,
      'عميل طلب'
    )
    RETURNING id INTO v_ben;
  ELSE
    UPDATE public.beneficiaries
    SET name = COALESCE(NULLIF(trim(COALESCE(p_customer_name, '')), ''), name),
        phone = COALESCE(NULLIF(trim(COALESCE(p_customer_phone, '')), ''), phone),
        alternate_phone = COALESCE(NULLIF(trim(COALESCE(p_alternate_phone, '')), ''), alternate_phone),
        city = COALESCE(NULLIF(trim(COALESCE(p_city, '')), ''), city),
        landmark = COALESCE(NULLIF(trim(COALESCE(p_landmark, '')), ''), landmark),
        updated_at = now()
    WHERE id = v_ben AND user_id = v_user;
  END IF;

  INSERT INTO public.orders (
    user_id, beneficiary_id, zone_id, address, notes, idempotency_key, merchant_id, shipping_cost
  )
  VALUES (
    v_user, v_ben, p_zone_id, p_address, p_notes, p_idempotency_key, p_merchant_id, v_shipping
  )
  RETURNING id INTO v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_prod
    FROM public.products
    WHERE id = (v_item->>'product_id')::uuid AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'منتج غير صحيح'; END IF;

    v_var := NULLIF(v_item->>'variant_id', '')::uuid;
    IF v_var IS NOT NULL THEN
      PERFORM 1
      FROM public.product_variants
      WHERE id = v_var AND product_id = v_prod.id AND user_id = v_user;
      IF NOT FOUND THEN RAISE EXCEPTION 'الصنف الفرعي لا يتبع المنتج'; END IF;
    END IF;

    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    v_price := COALESCE((v_item->>'unit_price')::numeric, v_prod.sale_price);
    v_cost := COALESCE((v_item->>'unit_cost')::numeric, v_prod.purchase_price, 0);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'الكمية لازم تكون أكبر من صفر'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'السعر لا يكون سالبًا'; END IF;
    IF v_cost < 0 THEN RAISE EXCEPTION 'سعر التكلفة لا يكون سالبًا'; END IF;

    INSERT INTO public.order_items (
      order_id, user_id, product_id, variant_id, quantity, unit_price, unit_cost, total_price, notes
    )
    VALUES (
      v_id, v_user, v_prod.id, v_var, v_qty, v_price, v_cost, v_qty * v_price, v_item->>'notes'
    );
    v_total := v_total + v_qty * v_price;
  END LOOP;

  -- total_amount remains the products subtotal; shipping is stored separately.
  UPDATE public.orders SET total_amount = v_total WHERE id = v_id;
  RETURN v_id;
END
$function$;

-- Preserve existing 8-argument callers (imports, API clients, and webhook code).
CREATE OR REPLACE FUNCTION public.dafter_create_order(
  p_beneficiary_id uuid,
  p_zone_id uuid,
  p_items jsonb,
  p_idempotency_key text,
  p_address text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN public.dafter_create_order(
    p_beneficiary_id,
    p_zone_id,
    p_items,
    p_idempotency_key,
    p_address,
    p_notes,
    p_customer_name,
    p_customer_phone,
    NULL,
    NULL,
    NULL,
    NULL,
    0
  );
END
$function$;

REVOKE ALL ON FUNCTION public.dafter_create_order(uuid, uuid, jsonb, text, text, text, text, text, text, text, text, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dafter_create_order(uuid, uuid, jsonb, text, text, text, text, text, text, text, text, uuid, numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';


-- Unified database sync: variant cost and one outbound status trigger.
alter table public.product_variants
  add column if not exists purchase_price numeric not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'product_variants_purchase_price_nonnegative'
      and conrelid = 'public.product_variants'::regclass
  ) then
    alter table public.product_variants
      add constraint product_variants_purchase_price_nonnegative
      check (purchase_price >= 0) not valid;
  end if;
end;
$$;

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
  if new.modrator_order_id is null then return new; end if;
  if coalesce(new.metadata->>'source', '') = 'modrator' then return new; end if;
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

drop trigger if exists orders_modrator_outbox_status on public.orders;
drop trigger if exists orders_modrator_status_outbox on public.orders;
create trigger orders_modrator_status_outbox
after update of status, return_state on public.orders
for each row execute function public.enqueue_modrator_order_status_event();

comment on column public.product_variants.purchase_price is
  'Cost price per variant, used for inbound orders and inventory costing.';
notify pgrst, 'reload schema';
