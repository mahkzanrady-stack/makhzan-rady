DO $mig$
DECLARE d text; o text; fn oid;
BEGIN
  SELECT p.oid INTO fn FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='apply_modrator_order_event' LIMIT 1;
  d := pg_get_functiondef(fn); o := d;
  d := replace(d, $a$IF v_item->>'name' IS NULL OR v_item->>'cost_price' IS NULL THEN RAISE EXCEPTION 'product_mapping_required'; END IF;$a$, $a$IF v_item->>'name' IS NULL THEN RAISE EXCEPTION 'product_mapping_required'; END IF;$a$);
  IF d = o THEN RAISE EXCEPTION 'patch1_failed'; END IF; o := d;
  d := replace(d, $a$0,(v_item->>'cost_price')::numeric,(v_item->>'unit_price')::numeric,v_item->>'modrator_product_id')$a$, $a$0,coalesce((v_item->>'cost_price')::numeric,0),(v_item->>'unit_price')::numeric,v_item->>'modrator_product_id')$a$);
  IF d = o THEN RAISE EXCEPTION 'patch2_failed'; END IF; o := d;
  d := replace(d, $a$IF v_variant IS NULL THEN RAISE EXCEPTION 'variant_mapping_required'; END IF;$a$, $a$IF v_variant IS NULL THEN INSERT INTO public.product_variants(user_id,product_id,name,sale_price,purchase_price,modrator_variant_id) VALUES(p_user_id,v_product,coalesce(nullif(v_item->>'variant_name',''),nullif(v_item->>'variant_label',''),v_item->>'name','متغير'),(v_item->>'unit_price')::numeric,coalesce((v_item->>'cost_price')::numeric,v_cost,0),v_item->>'modrator_variant_id') RETURNING id INTO v_variant; END IF;$a$);
  IF d = o THEN RAISE EXCEPTION 'patch3_failed'; END IF; o := d;
  d := replace(d, $a$coalesce((v_item->>'cost_price')::numeric,v_cost)$a$, $a$coalesce((v_item->>'cost_price')::numeric,v_cost,0)$a$);
  IF d = o THEN RAISE EXCEPTION 'patch4_failed'; END IF;
  EXECUTE d;
END $mig$;