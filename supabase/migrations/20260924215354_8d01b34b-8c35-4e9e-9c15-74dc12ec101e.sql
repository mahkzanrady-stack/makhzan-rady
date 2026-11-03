DROP FUNCTION IF EXISTS public.dafter_create_order(uuid, uuid, jsonb, text, text, text);
CREATE FUNCTION public.dafter_create_order(p_beneficiary_id uuid, p_zone_id uuid, p_items jsonb, p_idempotency_key text, p_address text DEFAULT NULL, p_notes text DEFAULT NULL, p_customer_name text DEFAULT NULL, p_customer_phone text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid(); v_id uuid; v_item jsonb; v_prod public.products%ROWTYPE;
  v_qty numeric; v_price numeric; v_total numeric := 0; v_var uuid; v_ben uuid := p_beneficiary_id;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF COALESCE(trim(p_idempotency_key),'') = '' THEN RAISE EXCEPTION 'مفتاح العملية مطلوب'; END IF;
  SELECT id INTO v_id FROM public.orders WHERE user_id = v_user AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN v_id; END IF;
  IF v_ben IS NULL THEN
    IF COALESCE(trim(p_customer_name),'') = '' THEN RAISE EXCEPTION 'اسم العميل مطلوب'; END IF;
  ELSE
    PERFORM 1 FROM public.beneficiaries WHERE id = v_ben AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'المستفيد غير صحيح'; END IF;
  END IF;
  PERFORM 1 FROM public.delivery_zones WHERE id = p_zone_id AND user_id = v_user AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'منطقة التوصيل غير صحيحة'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'الطلب لازم يحتوي على منتج واحد على الأقل'; END IF;

  -- عميل الطلب المكتوب يدويًا: يُحفظ مع الطلب فقط (غير نشط فلا يظهر في القوائم المنسدلة)
  IF v_ben IS NULL THEN
    INSERT INTO public.beneficiaries (user_id, name, kind, phone, is_active, notes)
    VALUES (v_user, trim(p_customer_name), 'customer', NULLIF(trim(COALESCE(p_customer_phone,'')),''), false, 'عميل طلب')
    RETURNING id INTO v_ben;
  END IF;

  INSERT INTO public.orders (user_id, beneficiary_id, zone_id, address, notes, idempotency_key)
  VALUES (v_user, v_ben, p_zone_id, p_address, p_notes, p_idempotency_key) RETURNING id INTO v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::uuid AND user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'منتج غير صحيح'; END IF;
    v_var := NULLIF(v_item->>'variant_id','')::uuid;
    IF v_var IS NOT NULL THEN
      PERFORM 1 FROM public.product_variants WHERE id = v_var AND product_id = v_prod.id AND user_id = v_user;
      IF NOT FOUND THEN RAISE EXCEPTION 'الصنف الفرعي لا يتبع المنتج'; END IF;
    END IF;
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    v_price := COALESCE((v_item->>'unit_price')::numeric, v_prod.sale_price);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'الكمية لازم تكون أكبر من صفر'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'السعر لا يكون سالبًا'; END IF;
    INSERT INTO public.order_items (order_id, user_id, product_id, variant_id, quantity, unit_price, unit_cost, total_price, notes)
    VALUES (v_id, v_user, v_prod.id, v_var, v_qty, v_price, COALESCE(v_prod.purchase_price,0), v_qty * v_price, v_item->>'notes');
    v_total := v_total + v_qty * v_price;
  END LOOP;
  UPDATE public.orders SET total_amount = v_total WHERE id = v_id;
  RETURN v_id;
END $function$;

ALTER TABLE public.import_batches
  ADD COLUMN IF NOT EXISTS total_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS success_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS failed_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS failures jsonb NOT NULL DEFAULT '[]'::jsonb;

DROP FUNCTION IF EXISTS public.dafter_register_import_batch(uuid[], text);
CREATE FUNCTION public.dafter_register_import_batch(p_order_ids uuid[], p_source_name text, p_total int DEFAULT NULL, p_failures jsonb DEFAULT '[]'::jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_n int := 0; v_req int := COALESCE(array_length(p_order_ids,1),0); v_fail int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'الجلسة منتهية — سجّل الدخول مرة أخرى'; END IF;
  IF p_failures IS NULL OR jsonb_typeof(p_failures) <> 'array' THEN p_failures := '[]'::jsonb; END IF;
  v_fail := jsonb_array_length(p_failures);
  IF v_req = 0 AND v_fail = 0 THEN RAISE EXCEPTION 'لا توجد طلبات لتسجيلها في دفعة الاستيراد'; END IF;
  IF v_req > 0 THEN
    SELECT count(*) INTO v_n FROM orders WHERE id = ANY(p_order_ids) AND user_id = v_uid AND import_batch_id IS NULL;
    IF v_n <> v_req THEN RAISE EXCEPTION 'بعض الطلبات غير موجودة أو مرتبطة بدفعة أخرى'; END IF;
  END IF;
  INSERT INTO import_batches(user_id, source_name, orders_count, total_count, success_count, failed_count, failures)
  VALUES (v_uid, p_source_name, v_n, COALESCE(p_total, v_n + v_fail), v_n, v_fail, p_failures) RETURNING id INTO v_id;
  IF v_req > 0 THEN UPDATE orders SET import_batch_id = v_id WHERE id = ANY(p_order_ids); END IF;
  RETURN v_id;
END $function$;