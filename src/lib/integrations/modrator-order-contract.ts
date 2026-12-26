import { z } from "zod";

const optionalNullableString = (max: number) =>
  z.preprocess((value) => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed;
    }
    return value;
  }, z.string().max(max).optional());

const optionalNullableNumber = () =>
  z.preprocess(
    (value) => (value === null || value === undefined || value === "" ? undefined : value),
    z.number().finite().nonnegative().optional(),
  );

const optionalNullablePositiveNumber = () =>
  optionalNullableNumber().refine((value) => value === undefined || value > 0, {
    message: "must be greater than zero",
  });

const optionalNullableUuid = () =>
  z.preprocess((value) => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed;
    }
    return value;
  }, z.string().uuid().optional());

const optionalNullableObject = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === null || value === "" ? undefined : value), schema.optional());

const optionalOccurredAt = z.preprocess((value) => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }
  return value;
}, z.string().datetime({ offset: true }).optional());

const customer = z.object({
  name: optionalNullableString(300),
  phone: optionalNullableString(80),
  alternate_phone: optionalNullableString(80),
  governorate: optionalNullableString(300),
  region: optionalNullableString(300),
  city: optionalNullableString(300),
  address: optionalNullableString(2000),
  landmark: optionalNullableString(1000),
});

const item = z.object({
  modrator_product_id: optionalNullableString(200),
  modrator_variant_id: optionalNullableString(200),
  dafter_product_id: optionalNullableUuid(),
  dafter_variant_id: optionalNullableUuid(),
  name: optionalNullableString(300),
  variant_name: optionalNullableString(300),
  variant_label: optionalNullableString(300),
  quantity: optionalNullablePositiveNumber(),
  unit_price: optionalNullableNumber(),
  cost_price: optionalNullableNumber(),
  total_price: optionalNullableNumber(),
  notes: optionalNullableString(2000),
});

const merchant = z.object({
  merchant_id: optionalNullableString(200),
  name: optionalNullableString(300),
  phone: optionalNullableString(80),
});

const financials = z.object({
  items_subtotal: optionalNullableNumber(),
  shipping_fee: optionalNullableNumber(),
  total_cod_amount: optionalNullableNumber(),
});

const isOrderUpsert = (event: string) => event === "order.created" || event === "order.updated";

export const modratorOrderSchema = z
  .object({
    event: z.enum(["order.created", "order.updated", "order.status_changed", "order.cancelled"]),
    event_type: optionalNullableString(80),
    modrator_order_id: z.string().trim().min(1).max(200),
    occurred_at: optionalOccurredAt,
    installation_id: optionalNullableUuid(),
    idempotency_key: optionalNullableString(200),
    delivery_zone_id: optionalNullableUuid(),
    customer: optionalNullableObject(customer),
    merchant: optionalNullableObject(merchant),
    items: z.preprocess(
      (value) => (value === null || value === "" ? undefined : value),
      z.array(item).max(500).optional(),
    ),
    financials: optionalNullableObject(financials),
    status: optionalNullableString(80),
    notes: optionalNullableString(5000),
  })
  .superRefine((payload, context) => {
    if (!isOrderUpsert(payload.event)) return;

    if (payload.financials?.total_cod_amount === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["financials", "total_cod_amount"],
        message: "Required for order creation and update",
      });
    }

    if (!payload.items || payload.items.length < 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "At least one order item is required",
      });
      return;
    }

    for (const [index, entry] of payload.items.entries()) {
      if (!entry.modrator_product_id) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "modrator_product_id"],
          message: "Required for order creation and update",
        });
      }
    }
  });

export function extractModratorOrderMissingFields(error: z.ZodError): string[] {
  const fields: string[] = [];
  for (const issue of error.issues) {
    let field = "";
    for (const segment of issue.path) {
      if (typeof segment === "number") {
        field += `[${segment}]`;
      } else if (field === "") {
        field = String(segment);
      } else {
        field += `.${String(segment)}`;
      }
    }
    if (field !== "" && !fields.includes(field)) fields.push(field);
  }
  return fields;
}

export const INTEGRATION_SOURCES = {
  products: "Modrator",
  shippingRates: "Dafter",
  agents: "Dafter",
  finance: "Dafter",
  advertisingCosts: "Modrator",
  expenses: "Dafter",
} as const;
