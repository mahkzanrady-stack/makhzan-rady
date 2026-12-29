import { describe, expect, it } from "vitest";
import {
  DAFTER_TO_MODRATOR_STATUS,
  INTEGRATION_SOURCES,
  MODRATOR_ORDER_STATUSES,
  MODRATOR_TO_DAFTER_STATUS,
  extractModratorOrderMissingFields,
  modratorOrderSchema,
} from "./modrator-order-contract";

type TestPayload = {
  event: string;
  modrator_order_id?: unknown;
  occurred_at?: string;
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
  it("accepts order.created with only the three required conditions", () =>
    expect(modratorOrderSchema.safeParse(minimal("order.created")).success).toBe(true));

  it.each(["order.updated", "order.status_changed", "order.cancelled"])(
    "accepts %s with modrator_order_id only (partial update)",
    (event) => {
      expect(modratorOrderSchema.safeParse({ event, modrator_order_id: "order-1" }).success).toBe(
        true,
      );
    },
  );

  it("accepts an optional order_reference alongside the stable Modrator match id", () => {
    const parsed = modratorOrderSchema.parse({
      ...minimal("order.updated"),
      order_reference: "MOD-1042",
    });
    expect(parsed.modrator_order_id).toBe("order-1");
    expect(parsed.order_reference).toBe("MOD-1042");
    expect(
      modratorOrderSchema.parse({ ...minimal("order.updated"), order_reference: null })
        .order_reference,
    ).toBeUndefined();
  });

  it("accepts image_url and purchase_price as optional order item fields", () => {
    const withFields = modratorOrderSchema.parse({
      ...minimal("order.updated"),
      items: [
        { modrator_product_id: "product-1", image_url: "opaque-reference", purchase_price: 75 },
      ],
    });
    expect(withFields.items?.[0]).toMatchObject({
      image_url: "opaque-reference",
      purchase_price: 75,
    });
    expect(
      modratorOrderSchema.safeParse({
        ...minimal("order.updated"),
        items: [{ modrator_product_id: "product-1" }],
      }).success,
    ).toBe(true);
  });

  it("does not require image_url or purchase price in order items", () => {
    const payload = minimal("order.created");
    payload.items = [
      {
        modrator_product_id: "product-1",
        name: "منتج",
        image_url: "https://dafter.test/product.png",
        purchase_price: 75,
      },
    ];
    const parsed = modratorOrderSchema.parse(payload);
    expect(parsed.items?.[0]).toMatchObject({
      image_url: "https://dafter.test/product.png",
      purchase_price: 75,
    });
  });

  it("accepts order.created when every item has its required modrator_product_id", (event) => {
    const payload = minimal("order.created");
    payload.items = [
      { modrator_product_id: "product-1", name: "منتج 1" },
      { modrator_product_id: "product-2", name: "منتج 2" },
    ];

    expect(modratorOrderSchema.safeParse(payload).success).toBe(true);
  });

  it.each(["order.created", "order.updated"])(
    "rejects %s when the second item's modrator_product_id is empty and reports its exact path",
    (event) => {
      for (const value of [undefined, null, "", "   "]) {
        const payload = minimal(event);
        payload.items = [
          { modrator_product_id: "product-1", name: "منتج 1" },
          { modrator_product_id: "product-2", name: "منتج 2" },
        ];
        (payload.items[1] as Record<string, unknown>)["modrator_product_id"] = value;

        const result = modratorOrderSchema.safeParse(payload);
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.issues.map((issue) => issue.path)).toContainEqual([
            "items",
            1,
            "modrator_product_id",
          ]);
          expect(extractModratorOrderMissingFields(result.error)).toContain(
            "items[1].modrator_product_id",
          );
        }
      }
    },
  );

  it.each(["order.created"])(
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
    { label: "modrator_order_id", set: (payload, value) => (payload.modrator_order_id = value) },
    {
      label: "items[0].modrator_product_id",
      set: (payload, value) => {
        (payload.items as Array<Record<string, unknown>>)[0]!["modrator_product_id"] = value;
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

  it("requires a timezone-qualified event time when one is sent, and accepts its absence", () => {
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
    const withoutOccurredAt = minimal("order.updated");
    delete withoutOccurredAt.occurred_at;
    expect(modratorOrderSchema.safeParse(withoutOccurredAt).success).toBe(true);
    expect(
      modratorOrderSchema.safeParse({ ...minimal("order.updated"), occurred_at: null }).success,
    ).toBe(true);
    expect(
      modratorOrderSchema.safeParse({ ...minimal("order.updated"), occurred_at: "" }).success,
    ).toBe(true);
  });

  it("accepts the minimal Golden Payload A for order.created without customer, item names, occurred_at, shipping_fee or delivery zone", (event) => {
    const payload: TestPayload = {
      event: "order.created",
      modrator_order_id: "order-1",
      items: [{ modrator_product_id: "product-1" }],
      financials: { total_cod_amount: 125 },
    };
    expect(modratorOrderSchema.safeParse(payload).success).toBe(true);
  });

  it("accepts event_type alongside the standard event field", () => {
    const payload = minimal("order.created");
    payload["event_type"] = "order.created";
    expect(modratorOrderSchema.safeParse(payload).success).toBe(true);
  });

  it("accepts all 11 Modrator statuses and rejects unlisted ones", () => {
    expect(MODRATOR_ORDER_STATUSES).toEqual([
      "pending",
      "confirmed",
      "review",
      "deferred",
      "shipped",
      "delivered",
      "partially_delivered",
      "partially_returned",
      "returned",
      "cancelled",
      "redispatch",
    ]);
    for (const status of MODRATOR_ORDER_STATUSES) {
      const payload = minimal("order.status_changed");
      payload.status = status;
      expect(modratorOrderSchema.safeParse(payload).success).toBe(true);
    }
    for (const status of ["in_delivery", "new", "unknown_status"]) {
      const payload = minimal("order.status_changed");
      payload.status = status;
      expect(modratorOrderSchema.safeParse(payload).success).toBe(false);
    }
    const absent = minimal("order.status_changed");
    delete absent.status;
    expect(modratorOrderSchema.safeParse(absent).success).toBe(true);
    const explicitNull = minimal("order.status_changed");
    explicitNull.status = null;
    expect(modratorOrderSchema.safeParse(explicitNull).success).toBe(true);
  });

  it("maps all 11 statuses 1:1 in both directions", () => {
    expect(MODRATOR_TO_DAFTER_STATUS).toEqual({
      pending: "new",
      confirmed: "confirmed",
      review: "review",
      deferred: "postponed",
      shipped: "assigned",
      delivered: "delivered",
      partially_delivered: "partially_delivered",
      partially_returned: "returned_partial",
      returned: "returned_full",
      cancelled: "cancelled",
      redispatch: "redispatch",
    });
    expect(DAFTER_TO_MODRATOR_STATUS).toEqual({
      new: "pending",
      confirmed: "confirmed",
      review: "review",
      postponed: "deferred",
      assigned: "shipped",
      received: "shipped",
      delivered: "delivered",
      partially_delivered: "partially_delivered",
      returned_partial: "partially_returned",
      returned_full: "returned",
      cancelled: "cancelled",
      redispatch: "redispatch",
    });
  });

  it("rejects negative or null total_cod_amount and empty items", () => {
    const negative = minimal("order.created");
    (negative.financials as Record<string, unknown>)["total_cod_amount"] = -1;
    expect(modratorOrderSchema.safeParse(negative).success).toBe(false);
    const nullCod = minimal("order.created");
    (nullCod.financials as Record<string, unknown>)["total_cod_amount"] = null;
    const nullResult = modratorOrderSchema.safeParse(nullCod);
    expect(nullResult.success).toBe(false);
    if (!nullResult.success) {
      expect(extractModratorOrderMissingFields(nullResult.error)).toContain(
        "financials.total_cod_amount",
      );
    }
    const emptyItems = minimal("order.created");
    emptyItems.items = [];
    const emptyResult = modratorOrderSchema.safeParse(emptyItems);
    expect(emptyResult.success).toBe(false);
    if (!emptyResult.success) {
      expect(extractModratorOrderMissingFields(emptyResult.error)).toContain("items");
    }
    const missingItems = minimal("order.created");
    delete missingItems.items;
    expect(modratorOrderSchema.safeParse(missingItems).success).toBe(false);
  });

  it("extracts exact technical missing-field names without duplicates", () => {
    const payload = minimal("order.created");
    payload.modrator_order_id = "";
    payload.items = [{ modrator_product_id: "product-1" }, { modrator_product_id: "" }];
    delete (payload.financials as Record<string, unknown>)["total_cod_amount"];
    const result = modratorOrderSchema.safeParse(payload);
    expect(result.success).toBe(false);
    if (!result.success) {
      const missing = extractModratorOrderMissingFields(result.error);
      expect(missing).toContain("modrator_order_id");
      expect(missing).toContain("items[1].modrator_product_id");
      expect(missing).toContain("financials.total_cod_amount");
      expect(new Set(missing).size).toBe(missing.length);
    }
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
