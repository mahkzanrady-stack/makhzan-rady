REVOKE EXECUTE ON FUNCTION public.dafter_create_order(uuid, uuid, jsonb, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dafter_register_import_batch(uuid[], text, int, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dafter_create_order(uuid, uuid, jsonb, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dafter_register_import_batch(uuid[], text, int, jsonb) TO authenticated;