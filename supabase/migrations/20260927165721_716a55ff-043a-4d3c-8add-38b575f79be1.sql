REVOKE EXECUTE ON FUNCTION public.dafter_create_return(uuid, return_source, jsonb, text, text, numeric, numeric, text, numeric) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.dafter_receive_return(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dafter_create_return(uuid, return_source, jsonb, text, text, numeric, numeric, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dafter_receive_return(uuid, text) TO authenticated;