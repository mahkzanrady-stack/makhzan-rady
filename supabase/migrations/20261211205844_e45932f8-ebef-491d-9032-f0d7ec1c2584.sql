DO $patch$
DECLARE d text;
BEGIN
 SELECT pg_get_functiondef('public.apply_modrator_order_event(uuid,uuid,text,text,jsonb)'::regprocedure) INTO d;
 d := replace(d,' INSERT INTO public.integration_inbox_events(user_id,installation_id,event_key,event_type,payload_hash,order_id,result)', ' IF v_order.id IS NOT NULL AND coalesce(v_result->>''reason'','''')<>''stale_version'' AND NOT coalesce((v_result->>''duplicate'')::boolean,false) THEN
   PERFORM set_config(''dafter.integration_origin'',''modrator'',true);
   UPDATE public.orders SET metadata=metadata||jsonb_build_object(''installation_id'',p_installation_id,''modrator_occurred_at'',v_occurred) WHERE id=v_order.id AND user_id=p_user_id;
 END IF;
 INSERT INTO public.integration_inbox_events(user_id,installation_id,event_key,event_type,payload_hash,order_id,result)');
 IF position('coalesce(v_result->>''reason'','''')<>''stale_version''' in d)=0 THEN RAISE EXCEPTION 'watermark_patch_failed'; END IF;
 EXECUTE d;
END
$patch$;
DO $tests$
DECLARE u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); ins uuid:=gen_random_uuid(); other_ins uuid:=gen_random_uuid(); z uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); oid uuid; p jsonb; r jsonb; t text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
BEGIN
 BEGIN
  INSERT INTO auth.users(id,email) VALUES(u,'integration-'||u::text||'@example.invalid');
  INSERT INTO public.oauth_server_clients(id,client_id,client_secret_hash,name,allowed_scopes,redirect_uris) VALUES(c,'test-'||c::text,t,'Modrator',ARRAY['orders:write'],ARRAY['https://example.invalid/oauth/callback']);
  INSERT INTO public.dafter_modrator_installations(installation_id,user_id,client_id,status) VALUES(ins,u,c,'active'),(other_ins,u,c,'active');
  INSERT INTO public.oauth_server_tokens(client_id,user_id,access_token_hash,refresh_token_hash,scopes,expires_at,refresh_expires_at,installation_id) VALUES(c,u,t,encode(extensions.digest(t,'sha256'),'hex'),ARRAY['orders:write'],now()+interval '1 hour',now()+interval '1 day',ins);
  INSERT INTO public.governorates(id,name) VALUES(g,'اختبار محافظة '||g::text);
  INSERT INTO public.delivery_zones(id,user_id,name,governorate_id) VALUES(z,u,'اختبار منطقة',g);
  p:=jsonb_build_object('event','order.created','idempotency_key','create','modrator_order_id','test-'||u::text,'occurred_at','2026-12-11T20:00:00Z','delivery_zone_id',z,'customer',jsonb_build_object('name','عميل اختبار','phone',u::text,'governorate','اسم غير معتمد','region','منطقة غير معتمدة'),'items',jsonb_build_array(jsonb_build_object('name','منتج اختبار','modrator_product_id',u::text,'quantity',1,'unit_price',100,'cost_price',50)),'financials',jsonb_build_object('items_subtotal',100,'shipping_fee',40,'total_cod_amount',140),'notes','ملاحظة مستقلة');
  r:=public.apply_modrator_order_event(u,ins,t,'hash-create',p); oid:=(r->>'order_id')::uuid;
  IF oid IS NULL THEN RAISE EXCEPTION 'test_create_failed: %',r; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=oid AND customer_governorate='اختبار محافظة '||g::text AND customer_region='اختبار منطقة' AND notes='ملاحظة مستقلة') THEN RAISE EXCEPTION 'test_location_snapshot_failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.beneficiaries WHERE user_id=u AND governorate='اختبار محافظة '||g::text AND region='اختبار منطقة' AND notes IS NULL) THEN RAISE EXCEPTION 'test_customer_fields_failed'; END IF;
  r:=public.apply_modrator_order_event(u,ins,t,'hash-create',p);
  IF coalesce((r->>'duplicate')::boolean,false)<>true THEN RAISE EXCEPTION 'test_duplicate_failed'; END IF;
  p:=p||jsonb_build_object('event','order.updated','idempotency_key','newer','occurred_at','2026-12-11T20:02:00Z','notes','أحدث','financials',jsonb_build_object('items_subtotal',120,'shipping_fee',999,'total_cod_amount',1119));
  r:=public.apply_modrator_order_event(u,ins,t,'hash-newer',p);
  IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=oid AND notes='أحدث' AND total_amount=120 AND shipping_cost=40) THEN RAISE EXCEPTION 'test_update_or_local_shipping_failed: %',r; END IF;
  p:=p||jsonb_build_object('idempotency_key','older','occurred_at','2026-12-11T20:01:00Z','notes','قديم');
  r:=public.apply_modrator_order_event(u,ins,t,'hash-older',p);
  IF r->>'reason' IS DISTINCT FROM 'stale_version' OR NOT EXISTS(SELECT 1 FROM public.orders WHERE id=oid AND notes='أحدث' AND total_amount=120) THEN RAISE EXCEPTION 'test_stale_failed'; END IF;
  p:=p||jsonb_build_object('idempotency_key','equal','occurred_at','2026-12-11T20:02:00Z');
  r:=public.apply_modrator_order_event(u,ins,t,'hash-equal',p);
  IF r->>'reason' IS DISTINCT FROM 'stale_version' THEN RAISE EXCEPTION 'test_equal_time_failed'; END IF;
  BEGIN
   PERFORM public.apply_modrator_order_event(u,other_ins,t,'hash-other',p||jsonb_build_object('idempotency_key','other'));
   RAISE EXCEPTION 'test_installation_isolation_failed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
   PERFORM public.apply_modrator_order_event(gen_random_uuid(),ins,t,'hash-user',p||jsonb_build_object('idempotency_key','other-user'));
   RAISE EXCEPTION 'test_user_isolation_failed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.orders SET status='assigned' WHERE id=oid;
  p:=p||jsonb_build_object('idempotency_key','locked-new','occurred_at','2026-12-11T20:05:00Z');
  r:=public.apply_modrator_order_event(u,ins,t,'hash-locked',p);
  IF r->>'warning' IS DISTINCT FROM 'order_locked_financial_update' THEN RAISE EXCEPTION 'test_locked_failed'; END IF;
  r:=public.apply_modrator_order_event(u,ins,t,'hash-late-cancel',p||jsonb_build_object('event','order.cancelled','idempotency_key','late-cancel','occurred_at','2026-12-11T20:04:00Z'));
  IF r->>'reason' IS DISTINCT FROM 'stale_version' OR NOT EXISTS(SELECT 1 FROM public.orders WHERE id=oid AND status='assigned') THEN RAISE EXCEPTION 'test_locked_watermark_failed'; END IF;
  RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='integration_tests_passed_rollback_fixtures';
 EXCEPTION WHEN no_data_found THEN NULL;
 END;
END
$tests$;