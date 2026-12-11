REVOKE ALL ON FUNCTION public.dafter_set_order_shipping(uuid,numeric) FROM authenticated;
DROP FUNCTION public.dafter_set_order_shipping(uuid,numeric);
CREATE FUNCTION public.dafter_set_order_shipping(p_order_id uuid,p_amount numeric,p_user_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE o public.orders%ROWTYPE;
BEGIN
 IF p_user_id IS NULL THEN RAISE EXCEPTION 'authentication_required' USING ERRCODE='42501'; END IF;
 IF p_amount IS NULL OR p_amount<0 OR p_amount::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'invalid_shipping_amount'; END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE='42501'; END IF;
 IF o.status NOT IN ('new','postponed') THEN RAISE EXCEPTION 'order_shipping_locked'; END IF;
 UPDATE public.orders SET shipping_cost=p_amount,shipping_cost_confirmed=true,updated_at=now() WHERE id=o.id AND user_id=p_user_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.dafter_set_order_shipping(uuid,numeric,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dafter_set_order_shipping(uuid,numeric,uuid) TO service_role;