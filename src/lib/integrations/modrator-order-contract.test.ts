import { describe, expect, it } from "vitest";
import { INTEGRATION_SOURCES, modratorOrderSchema } from "./modrator-order-contract";

type TestPayload = {
  event: string;
  modrator_order_id?: unknown;
  occurred_at: string;
  customer?: Record<string, unknown> | null;
  financials?: Record<string, unknown> | null;
  items?: Array<Record<string, unknown>> | null;
  delivery_zone_id?: unknown;
  installation_id?: unknown;
  idempotency_key?: unknown;
  merchant?: Record<string, unknown> | null;
  notes?: unknown;
  status?: unknown;
  [key: string]: unknown;
};

const base: TestPayload = {
  event: "order.updated",
  modrator_order_id: "order-1",
  occurred_at: "2026-12-11T20:00:00Z",
  customer: {
    name: "عميل",
    phone: "01000000000",
    governorate: "القاهرة",
    region: "المعادي",
  },
  items: [{ modrator_product_id: "product-1", name: "منتج" }],
  financials: { total_cod_amount: 125 },
};

function minimal(event: string): TestPayload {
  return { ...structuredClone(base), event };
}

describe("Modrator order contract", () => {
  it.each(["order.created", "order.updated"])(
    "accepts %s with only the seven required fields",
    (event) => expect(modratorOrderSchema.safeParse(minimal(event)).success).toBe(true),
  );

  it.each(["order.created", "order.updated"])(
    "accepts %s when every item has its required fields",
    (event) => {
      const payload = minimal(event);
      payload.items = [
        { modrator_product_id: "product-1", name: "منتج 1" },
        { modrator_product_id: "product-2", name: "منتج 2" },
      ];

      expect(modratorOrderSchema.safeParse(payload).success).toBe(true);
    },
  );

  it.each(["order.created", "order.updated"])(
    "rejects %s when the second item's required field is empty and reports its exact path",
    (event) => {
      for (const field of ["modrator_product_id", "name"] as const) {
        for (const value of [undefined, null, "", "   "]) {
          const payload = minimal(event);
          payload.items = [
            { modrator_product_id: "product-1", name: "منتج 1" },
            { modrator_product_id: "product-2", name: "منتج 2" },
          ];
          (payload.items[1] as Record<string, unknown>)[field] = value;

          const result = modratorOrderSchema.safeParse(payload);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.issues.map((issue) => issue.path)).toContainEqual([
              "items",
              1,
              field,
            ]);
          }
        }
      }
    },
  );

  it.each(["order.created", "order.updated"])(
    "accepts %s when optional fields are null or empty strings",
    (event) => {
      const payload = minimal(event);
      payload.delivery_zone_id = "";
      payload.installation_id = null;
      payload.idempotency_key = "";
      payload.customer = {
        ...(payload.customer as Record<string, unknown>),
        alternate_phone: null,
        region: "",
        city: null,
        address: "",
        landmark: null,
      };
      payload.merchant = { merchant_id: "", name: null, phone: "" };
      payload.items = [
        {
          ...(payload.items as Array<Record<string, unknown>>)[0],
          modrator_variant_id: "",
          dafter_product_id: null,
          dafter_variant_id: "",
          quantity: null,
          unit_price: "",
          cost_price: null,
          total_price: "",
          notes: "",
        },
      ];
      payload.financials = {
        ...(payload.financials as Record<string, unknown>),
        items_subtotal: null,
        shipping_fee: "",
      };
      payload.notes = null;
      payload.status = "";

      expect(modratorOrderSchema.safeParse(payload).success).toBe(true);
    },
  );

  const requiredFields: Array<{
    label: string;
    set: (payload: TestPayload, value: unknown) => void;
  }> = [
    {
      label: "financials.total_cod_amount",
      set: (payload, value) => {
        (payload.financials as Record<string, unknown>)["total_cod_amount"] = value;
      },
    },
    {
      label: "customer.name",
      set: (payload, value) => {
        (payload.customer as Record<string, unknown>)["name"] = value;
      },
    },
    {
      label: "customer.governorate",
      set: (payload, value) => {
        (payload.customer as Record<string, unknown>)["governorate"] = value;
      },
    },
    {
      label: "customer.phone",
      set: (payload, value) => {
        (payload.customer as Record<string, unknown>)["phone"] = value;
      },
    },
    { label: "modrator_order_id", set: (payload, value) => (payload.modrator_order_id = value) },
    {
      label: "items[0].modrator_product_id",
      set: (payload, value) => {
        (payload.items as Array<Record<string, unknown>>)[0]!["modrator_product_id"] = value;
      },
    },
    {
      label: "items[0].name",
      set: (payload, value) => {
        (payload.items as Array<Record<string, unknown>>)[0]!["name"] = value;
      },
    },
  ];

  it.each(requiredFields)(
    "rejects created orders when $label is absent, null, or empty",
    ({ set }) => {
      for (const value of [undefined, null, ""]) {
        const payload = minimal("order.created");
        set(payload, value);
        expect(modratorOrderSchema.safeParse(payload).success).toBe(false);
      }
    },
  );

  it.each(["order.cancelled", "order.status_changed"])(
    "accepts %s with event identity only",
    (event) => {
      expect(
        modratorOrderSchema.safeParse({
          event,
          modrator_order_id: "order-1",
          occurred_at: "2026-12-11T20:00:00Z",
        }).success,
      ).toBe(true);
    },
  );

  it("requires a timezone-qualified event time", () => {
    expect(
      modratorOrderSchema.safeParse({ ...minimal("order.updated"), occurred_at: "yesterday" })
        .success,
    ).toBe(false);
    expect(
      modratorOrderSchema.safeParse({
        ...minimal("order.updated"),
        occurred_at: "2026-12-11T20:00:00",
      }).success,
    ).toBe(false);
    expect(modratorOrderSchema.safeParse(minimal("order.updated")).success).toBe(true);
  });

  it("rejects invalid optional UUIDs and non-positive quantities", () => {
    expect(
      modratorOrderSchema.safeParse({ ...minimal("order.created"), installation_id: "workspace" })
        .success,
    ).toBe(false);
    expect(
      modratorOrderSchema.safeParse({ ...minimal("order.created"), delivery_zone_id: "workspace" })
        .success,
    ).toBe(false);
    const withQuantity = minimal("order.created");
    withQuantity.items = [
      { ...(withQuantity.items as Array<Record<string, unknown>>)[0], quantity: 0 },
    ];
    expect(modratorOrderSchema.safeParse(withQuantity).success).toBe(false);
  });

  it("keeps governorate and region separate from notes", () => {
    const payload = minimal("order.updated");
    payload.notes = "ملاحظة طلب";
    const data = modratorOrderSchema.parse(payload);
    expect(data.customer?.governorate).toBe("القاهرة");
    expect(data.customer?.region).toBe("المعادي");
    expect(data.notes).toBe("ملاحظة طلب");
  });

  it("preserves integration source ownership", () => {
    expect(INTEGRATION_SOURCES.products).toBe("Modrator");
    expect(INTEGRATION_SOURCES.shippingRates).toBe("Dafter");
    expect(INTEGRATION_SOURCES.agents).toBe("Dafter");
    expect(INTEGRATION_SOURCES.finance).toBe("Dafter");
    expect(INTEGRATION_SOURCES.advertisingCosts).toBe("Modrator");
    expect(INTEGRATION_SOURCES.expenses).toBe("Dafter");
  });
});
