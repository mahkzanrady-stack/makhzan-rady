import { describe, expect, it } from "vitest";
import {
  extractModratorProductMissingFields,
  modratorProductSchema,
} from "./modrator-product-contract";

const base = {
  event: "product.created",
  modrator_product_id: "product-1",
  name: "منتج",
};

describe("Modrator product contract", () => {
  it("accepts the required product identity and optional image/cost fields", () => {
    expect(modratorProductSchema.safeParse(base).success).toBe(true);
    expect(
      modratorProductSchema.safeParse({
        ...base,
        event: "product.updated",
        image_url: "https://cdn.example.test/product.png",
        purchase_price: 0,
      }).success,
    ).toBe(true);
  });

  it("accepts product.updated without a name and requires a name for product.created", () => {
    expect(
      modratorProductSchema.safeParse({
        event: "product.updated",
        modrator_product_id: "product-1",
      }).success,
    ).toBe(true);
    const createdWithoutName = modratorProductSchema.safeParse({
      event: "product.created",
      modrator_product_id: "product-1",
    });
    expect(createdWithoutName.success).toBe(false);
    if (!createdWithoutName.success) {
      expect(createdWithoutName.error.issues[0]?.path).toEqual(["name"]);
      expect(createdWithoutName.error.issues[0]?.message).toBe("name_required_on_create");
    }
  });

  it("does not require image_url to be public or a direct URL at the Dafter boundary", () => {
    expect(
      modratorProductSchema.safeParse({ ...base, image_url: "opaque-image-reference" }).success,
    ).toBe(true);
  });

  it("rejects unsupported events, missing identity/name, and negative or nonnumeric purchase prices", () => {
    for (const payload of [
      { ...base, event: "product.deleted" },
      { ...base, modrator_product_id: " " },
      { ...base, name: " " },
      { ...base, purchase_price: -0.01 },
      { ...base, purchase_price: "25" },
    ]) {
      expect(modratorProductSchema.safeParse(payload).success).toBe(false);
    }
  });

  it("accepts optional event time and idempotency key when valid", () => {
    expect(
      modratorProductSchema.safeParse({
        ...base,
        occurred_at: "2026-12-29T17:00:00Z",
        idempotency_key: "product-event-1",
      }).success,
    ).toBe(true);
    expect(modratorProductSchema.safeParse({ ...base, occurred_at: "invalid" }).success).toBe(
      false,
    );
  });

  it("returns exact missing field paths", () => {
    const parsed = modratorProductSchema.safeParse({
      event: "product.created",
      modrator_product_id: "product-1",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(extractModratorProductMissingFields(parsed.error)).toEqual(["name"]);
    }
  });
});
