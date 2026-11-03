REVOKE EXECUTE ON FUNCTION public.dafter_post_delivery_ledger(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.dafter_post_return_ledger(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.dafter_entry_active(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dafter_set_sender_shipping(uuid, numeric, text, text) FROM PUBLIC, anon;