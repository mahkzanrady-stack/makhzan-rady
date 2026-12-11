ALTER TABLE public.beneficiaries ADD COLUMN IF NOT EXISTS governorate text, ADD COLUMN IF NOT EXISTS region text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_governorate text, ADD COLUMN IF NOT EXISTS customer_region text;
DO $migration$
DECLARE d text; old_d text;
BEGIN
 SELECT pg_get_functiondef('public.apply_modrator_order_event(uuid,uuid,text,text,jsonb)'::regprocedure) INTO d;
 old_d := d;
 d := replace(d, 'v_existing boolean; v_prior timestamptz;', 'v_existing boolean; v_prior timestamptz; v_governorate text; v_region text;');
 d := replace(d, 'v_order.metadata->>''installation_id'' IS NOT NULL AND v_order.metadata->>''installation_id''<>p_installation_id::text', 'v_order.metadata->>''installation_id'' IS DISTINCT FROM p_installation_id::text');
 d := replace(d, 'coalesce(v_order.metadata->>''modrator_occurred_at'',v_order.metadata->>''occurred_at'')', 'coalesce(v_order.metadata->>''modrator_occurred_at'',v_order.metadata->>''occurred_at'',v_order.occurred_at::text)');
 d := replace(d, 'phone,alternate_phone,city,landmark,notes) VALUES', 'phone,alternate_phone,city,landmark,governorate,region) VALUES');
 d := replace(d, 'p_payload->''customer''->>''landmark'',p_payload->''customer''->>''governorate'') RETURNING', 'p_payload->''customer''->>''landmark'',v_governorate,v_region) RETURNING');
 d := replace(d, 'city=p_payload->''customer''->>''city'',landmark=p_payload->''customer''->>''landmark'',updated_at', 'city=p_payload->''customer''->>''city'',landmark=p_payload->''customer''->>''landmark'',governorate=v_governorate,region=v_region,updated_at');
 d := replace(d, 'SELECT id INTO v_customer FROM public.beneficiaries', 'SELECT g.name,z.name INTO v_governorate,v_region FROM public.delivery_zones z LEFT JOIN public.governorates g ON g.id=z.governorate_id WHERE z.id=v_zone AND z.user_id=p_user_id;
      SELECT id INTO v_customer FROM public.beneficiaries');
 d := replace(d, 'shipping_cost=(p_payload->''financials''->>''shipping_fee'')::numeric,metadata=', 'customer_governorate=v_governorate,customer_region=v_region,metadata=');
 d := replace(d, 'zone_id,address,notes,total_amount,shipping_cost,modrator_order_id', 'zone_id,customer_governorate,customer_region,address,notes,total_amount,shipping_cost,modrator_order_id');
 d := replace(d, 'v_merchant,v_zone,p_payload->''customer''->>''address''', 'v_merchant,v_zone,v_governorate,v_region,p_payload->''customer''->>''address''');
 IF d = old_d OR position('governorate,region) VALUES' in d)=0 OR position('IS DISTINCT FROM p_installation_id::text' in d)=0 OR position('customer_governorate=v_governorate' in d)=0 THEN RAISE EXCEPTION 'integration_function_patch_not_applied'; END IF;
 EXECUTE d;
END
$migration$;
REVOKE ALL ON FUNCTION public.apply_modrator_order_event(uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_modrator_order_event(uuid,uuid,text,text,jsonb) TO service_role;
UPDATE public.oauth_server_clients SET allowed_scopes=array_append(allowed_scopes,'orders:write'),updated_at=now() WHERE name='Modrator' AND NOT ('orders:write'=ANY(allowed_scopes));
COMMENT ON COLUMN public.orders.customer_governorate IS 'Governorate snapshot from the Dafter delivery catalog at order acceptance; never stored in notes.';
COMMENT ON COLUMN public.orders.customer_region IS 'Delivery-region snapshot from the Dafter catalog at order acceptance; independent from notes.';