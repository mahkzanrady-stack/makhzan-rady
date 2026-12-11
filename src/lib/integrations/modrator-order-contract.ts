import { z } from "zod";

const customer = z.object({
  name: z.string().trim().min(1).max(300), phone: z.string().trim().min(1).max(80),
  alternate_phone: z.string().trim().max(80).optional(),
  governorate: z.string().trim().max(300).optional(), region: z.string().trim().max(300).optional(),
  city: z.string().trim().max(300).optional(), address: z.string().trim().max(2000).optional(),
  landmark: z.string().trim().max(1000).optional(),
});
const item = z.object({
  modrator_product_id: z.string().min(1).max(200).optional(),
  modrator_variant_id: z.string().min(1).max(200).optional(),
  dafter_product_id: z.string().uuid().optional(), dafter_variant_id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(300).optional(), quantity: z.number().finite().positive(),
  unit_price: z.number().finite().nonnegative(), cost_price: z.number().finite().nonnegative().optional(),
  total_price: z.number().finite().nonnegative().optional(), notes: z.string().max(2000).optional(),
}).refine((i) => Boolean(i.modrator_product_id || i.dafter_product_id || i.name));
export const modratorOrderSchema = z.object({
  event: z.enum(["order.created", "order.updated", "order.status_changed", "order.cancelled"]),
  modrator_order_id: z.string().trim().min(1).max(200),
  occurred_at: z.string().datetime({ offset: true }),
  installation_id: z.string().uuid().optional(), idempotency_key: z.string().trim().min(1).max(200).optional(),
  delivery_zone_id: z.string().uuid().optional(), customer: customer.optional(),
  merchant: z.object({ merchant_id: z.string().max(200).optional(), name: z.string().max(300).optional(), phone: z.string().max(80).optional() }).optional(),
  items: z.array(item).min(1).max(500).optional(),
  financials: z.object({ items_subtotal: z.number().finite().nonnegative(), shipping_fee: z.number().finite().nonnegative().default(0), total_cod_amount: z.number().finite().nonnegative().optional() }).optional(),
  status: z.string().max(80).optional(), notes: z.string().max(5000).optional(),
}).refine((p) => p.event === "order.cancelled" || p.event === "order.status_changed" || Boolean(p.customer && p.items && p.financials));

export const INTEGRATION_SOURCES = {
  products: "Modrator", shippingRates: "Dafter", agents: "Dafter",
  finance: "Dafter", advertisingCosts: "Modrator", expenses: "Dafter",
} as const;
