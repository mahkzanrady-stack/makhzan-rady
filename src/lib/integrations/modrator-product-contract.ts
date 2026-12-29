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

const optionalNullableUuid = () =>
  z.preprocess((value) => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed;
    }
    return value;
  }, z.string().uuid().optional());

const optionalOccurredAt = z.preprocess(
  (value) => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed;
    }
    return value;
  },
  z.string().datetime({ offset: true }).optional(),
);

export const modratorProductSchema = z.object({
  event: z.enum(["product.created", "product.updated"]),
  modrator_product_id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(300),
  image_url: optionalNullableString(4000),
  purchase_price: optionalNullableNumber(),
  occurred_at: optionalOccurredAt,
  idempotency_key: optionalNullableString(200),
  installation_id: optionalNullableUuid(),
});

export function extractModratorProductMissingFields(error: z.ZodError): string[] {
  const fields: string[] = [];
  for (const issue of error.issues) {
    const field = issue.path.map(String).join(".");
    if (field && !fields.includes(field)) fields.push(field);
  }
  return fields;
}
