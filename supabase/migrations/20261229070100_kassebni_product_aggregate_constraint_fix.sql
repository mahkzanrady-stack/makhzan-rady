ALTER TABLE public.integration_outbox_events DROP CONSTRAINT IF EXISTS integration_outbox_aggregate_entity_check;
ALTER TABLE public.integration_outbox_events ADD CONSTRAINT integration_outbox_aggregate_entity_check CHECK (
  ((aggregate_type = 'order') AND aggregate_id IS NOT NULL AND product_id IS NULL AND governorate_id IS NULL AND delivery_zone_id IS NULL)
  OR ((aggregate_type = 'product') AND aggregate_id IS NOT NULL AND product_id IS NOT NULL AND governorate_id IS NULL AND delivery_zone_id IS NULL)
  OR ((aggregate_type = 'governorate') AND aggregate_id IS NULL AND product_id IS NULL AND governorate_id IS NOT NULL AND delivery_zone_id IS NULL)
  OR ((aggregate_type = 'delivery_zone') AND aggregate_id IS NULL AND product_id IS NULL AND governorate_id IS NULL AND delivery_zone_id IS NOT NULL)
);