-- The foundation migration already created this broader trigger. Keep only the
-- status/return-state trigger from modrator_bidirectional_sync.
drop trigger if exists orders_modrator_outbox_status on public.orders;
