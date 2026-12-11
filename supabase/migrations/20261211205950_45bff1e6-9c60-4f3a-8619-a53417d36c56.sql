ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_cost_confirmed boolean NOT NULL DEFAULT true;
DO $patch$
DECLARE d text;
BEGIN
 SELECT pg_get_functiondef('public.apply_modrator_order_event(uuid,uuid,text,text,jsonb)'::regprocedure) INTO d;
 d:=replace(d,'total_amount,shipping_cost,modrator_order_id,idempotency_key','total_amount,shipping_cost,shipping_cost_confirmed,modrator_order_id,idempotency_key');
 d:=replace(d,'(p_payload->''financials''->>''items_subtotal'')::numeric,(p_payload->''financials''->>''shipping_fee'')::numeric,v_remote','(p_payload->''financials''->>''items_subtotal'')::numeric,0,false,v_remote');
 IF position('::numeric,0,false,v_remote' in d)=0 THEN RAISE EXCEPTION 'shipping_patch_failed'; END IF;
 EXECUTE d;
END
$patch$;
CREATE OR REPLACE FUNCTION public.dafter_set_order_shipping(p_order_id uuid,p_amount numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE o public.orders%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required' USING ERRCODE='42501'; END IF;
 IF p_amount IS NULL OR p_amount<0 OR p_amount::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'invalid_shipping_amount'; END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id AND user_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE='42501'; END IF;
 IF o.status NOT IN ('new','postponed') THEN RAISE EXCEPTION 'order_shipping_locked'; END IF;
 UPDATE public.orders SET shipping_cost=p_amount,shipping_cost_confirmed=true,updated_at=now() WHERE id=o.id AND user_id=auth.uid();
END
$fn$;
REVOKE ALL ON FUNCTION public.dafter_set_order_shipping(uuid,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dafter_set_order_shipping(uuid,numeric) TO authenticated;
COMMENT ON COLUMN public.orders.shipping_cost_confirmed IS 'New Modrator orders have no approved shipping amount until the owner sets it in Dafter; omit shipping from outbound data until then.';