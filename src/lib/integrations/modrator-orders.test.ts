import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  update: vi.fn(),
  match: vi.fn(),
  upsert: vi.fn(),
  auth: vi.fn(),
  dispatch: vi.fn(),
  dispatchBounded: vi.fn(),
  dispatchKassebni: vi.fn(),
  signature: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.rpc, from: mocks.from },
}));
vi.mock("./modrator-auth.server", () => ({ authenticateModratorRequest: mocks.auth }));
vi.mock("./modrator-dispatcher.server", () => ({
  dispatchModratorOutbox: mocks.dispatch,
  dispatchModratorOutboxBounded: mocks.dispatchBounded,
}));
vi.mock("./integration-dispatcher.server", () => ({
  dispatchIntegrationOutboxEvents: mocks.dispatchKassebni,
}));
import {
  buildModratorRpcPayload,
  escapeSqlLikePattern,
  receiveModratorOrder,
} from "./modrator-orders.server";

const installation = "11111111-1111-4111-8111-111111111111";
const body = {
  event: "order.cancelled",
  modrator_order_id: "order-1",
  occurred_at: "2026-12-11T20:00:00Z",
  installation_id: installation,
};

type OrderPayload = {
  event: string;
  modrator_order_id?: unknown;
  occurred_at?: string;
  customer?: Record<string, unknown> | null;
  financials?: Record<string, unknown> | null;
  items?: Array<Record<string, unknown>> | null;
  delivery_zone_id?: unknown;
  merchant?: Record<string, unknown> | null;
  notes?: unknown;
  [key: string]: unknown;
};

function validOrderPayload(event = "order.created"): OrderPayload {
  return {
    event,
    modrator_order_id: "order-1",
    occurred_at: "2026-12-11T20:00:00Z",
    customer: { name: "عميل", phone: "01000000000", governorate: "القاهرة" },
    financials: { total_cod_amount: 125 },
    items: [{ modrator_product_id: "product-1", name: "منتج" }],
  };
}

function request(payload: unknown = body, id = installation) {
  return new Request("https://dafter.test/api/public/integrations/modrator/orders", {
    method: "POST",
    headers: {
      authorization: "Bearer test-token-not-a-real-token",
      "x-dafter-installation-id": id,
      "idempotency-key": "event-1",
    },
    body: JSON.stringify(payload),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ userId: "user-a", installationId: installation, error: null });
  mocks.signature.mockResolvedValue(true);
  mocks.rpc.mockResolvedValue({ data: { order_id: "order-1", updated: true }, error: null });
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.update.mockReturnValue({ match: mocks.match });
  mocks.match.mockResolvedValue({ error: null });
  mocks.from.mockImplementation((table: string) =>
    table === "products" ? { update: mocks.update } : { upsert: mocks.upsert },
  );
  mocks.dispatch.mockResolvedValue({ processed: 0, results: [] });
  mocks.dispatchBounded.mockResolvedValue(undefined);
  mocks.dispatchKassebni.mockResolvedValue({ claimed: 0, delivered: 0, failed: 0, deadLetter: 0 });
});

describe("Modrator receiver isolation and atomic processing", () => {
  it("escapes SQL wildcard characters", () =>
    expect(escapeSqlLikePattern("50%_\\special")).toBe("50\\%\\_\\\\special"));

  it("refuses another workspace header before any write", async () => {
    expect(
      (await receiveModratorOrder(request(body, "22222222-2222-4222-8222-222222222222"))).status,
    ).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses another workspace in the signed body", async () => {
    expect(
      (
        await receiveModratorOrder(
          request({ ...body, installation_id: "22222222-2222-4222-8222-222222222222" }),
        )
      ).status,
    ).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("requires orders permission rather than profile permission", async () => {
    mocks.auth.mockResolvedValue({ userId: null, error: "insufficient_scope" });
    expect((await receiveModratorOrder(request())).status).toBe(403);
    expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), "orders:write");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("passes event time and trusted user to one atomic transaction", async () => {
    await receiveModratorOrder(request());
    expect(mocks.rpc).toHaveBeenCalledWith(
      "apply_modrator_order_event",
      expect.objectContaining({
        p_user_id: "user-a",
        p_installation_id: installation,
        p_payload: expect.objectContaining({
          occurred_at: "2026-12-11T20:00:00Z",
          idempotency_key: "event-1",
        }),
      }),
    );
  });

  it("passes order_reference atomically to the order RPC and dispatches Kassebni", async () => {
    const payload = validOrderPayload();
    payload["order_reference"] = "MOD-1042";

    const response = await receiveModratorOrder(request(payload));

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "apply_modrator_order_event",
      expect.objectContaining({
        p_payload: expect.objectContaining({ order_reference: "MOD-1042" }),
      }),
    );
    expect(mocks.dispatchKassebni).toHaveBeenCalledWith({
      appSlug: "kassebni",
      userId: "user-a",
    });
  });

  it("updates only sent product fields using the Modrator product id", async () => {
    const payload = validOrderPayload("order.updated");
    payload.items = [{ modrator_product_id: "product-1", image_url: "opaque-reference" }];
    expect((await receiveModratorOrder(request(payload))).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ image_url: "opaque-reference" });
    expect(mocks.match).toHaveBeenCalledWith({
      user_id: "user-a",
      modrator_product_id: "product-1",
    });
  });

  it("prefers the Dafter product id and updates only purchase_price when sent", async () => {
    const payload = validOrderPayload("order.updated");
    payload.items = [
      {
        dafter_product_id: "11111111-1111-4111-8111-111111111112",
        modrator_product_id: "product-1",
        purchase_price: 42,
      },
    ];
    expect((await receiveModratorOrder(request(payload))).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ purchase_price: 42 });
    expect(mocks.match).toHaveBeenCalledWith({
      user_id: "user-a",
      id: "11111111-1111-4111-8111-111111111112",
    });
  });

  it("returns product_processing_failed when product field persistence fails", async () => {
    const payload = validOrderPayload("order.updated");
    payload.items = [{ modrator_product_id: "product-1", purchase_price: 42 }];
    mocks.match.mockResolvedValue({ error: { message: "database error" } });
    const response = await receiveModratorOrder(request(payload));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "product_processing_failed" });
  });

  it("acknowledges stale events without reporting an update", async () => {
    mocks.rpc.mockResolvedValue({ data: { updated: false, reason: "stale_event" }, error: null });
    const response = await receiveModratorOrder(request());
    expect(await response.json()).toEqual({ updated: false, reason: "stale_event" });
  });

  it("passes explicit null keys to the RPC without adding absent keys", () => {
    const payload = buildModratorRpcPayload(
      {
        event: "order.updated",
        modrator_order_id: "order-1",
        status: "redispatch",
        notes: null,
        financials: { shipping_fee: null, shipping_cost_confirmed: false },
      },
      "2026-12-11T20:00:00.000Z",
      "event-1",
    );
    expect("notes" in payload).toBe(true);
    expect(payload["notes"]).toBeNull();
    expect("items" in payload).toBe(false);
    expect("customer" in payload).toBe(false);
    expect("address" in payload).toBe(false);
    expect(payload["occurred_at"]).toBe("2026-12-11T20:00:00.000Z");
    expect(payload["idempotency_key"]).toBe("event-1");
    const financials = payload["financials"] as Record<string, unknown>;
    expect("shipping_fee" in financials).toBe(true);
    expect(financials["shipping_fee"]).toBeNull();
  });

  it("forwards product image and purchase-price fields in order items", () => {
    const payload = buildModratorRpcPayload(
      {
        event: "order.updated",
        modrator_order_id: "order-1",
        items: [
          {
            modrator_product_id: "product-1",
            image_url: "https://dafter.test/product.png",
            purchase_price: 75,
          },
        ],
      },
      "2026-12-11T20:00:00.000Z",
      "event-1",
    );
    expect(payload["items"]).toEqual([
      {
        modrator_product_id: "product-1",
        image_url: "https://dafter.test/product.png",
        purchase_price: 75,
      },
    ]);
  });

  it("forwards explicit nulls from the raw body and never invents absent keys", async () => {
    const response = await receiveModratorOrder(
      request({
        event: "order.updated",
        modrator_order_id: "order-1",
        status: "redispatch",
        notes: null,
        financials: { shipping_fee: null, shipping_cost_confirmed: false },
      }),
    );
    expect(response.status).toBe(200);
    const rpcPayload = (mocks.rpc.mock.calls[0]?.[1] as { p_payload: Record<string, unknown> })
      .p_payload;
    expect("notes" in rpcPayload).toBe(true);
    expect(rpcPayload["notes"]).toBeNull();
    expect("items" in rpcPayload).toBe(false);
    expect("customer" in rpcPayload).toBe(false);
    const financials = rpcPayload["financials"] as Record<string, unknown>;
    expect("shipping_fee" in financials).toBe(true);
    expect(financials["shipping_fee"]).toBeNull();
    expect(financials["shipping_cost_confirmed"]).toBe(false);
  });

  it("rejects invalid event time before writing", async () => {
    expect((await receiveModratorOrder(request({ ...body, occurred_at: "invalid" }))).status).toBe(
      422,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  const requiredFields: Array<{
    label: string;
    missing: string;
    set: (payload: OrderPayload, value: unknown) => void;
  }> = [
    {
      label: "financials.total_cod_amount",
      missing: "financials.total_cod_amount",
      set: (payload, value) => {
        (payload.financials as Record<string, unknown>)["total_cod_amount"] = value;
      },
    },
    {
      label: "modrator_order_id",
      missing: "modrator_order_id",
      set: (payload, value) => (payload.modrator_order_id = value),
    },
    {
      label: "items[0].modrator_product_id",
      missing: "items[0].modrator_product_id",
      set: (payload, value) => {
        (payload.items as Array<Record<string, unknown>>)[0]!["modrator_product_id"] = value;
      },
    },
  ];

  it.each(requiredFields)(
    "returns 422 validation_error without calling the database when $label is absent, null, or empty",
    async ({ set, missing }) => {
      for (const value of [undefined, null, ""]) {
        const payload = validOrderPayload();
        set(payload, value);
        const response = await receiveModratorOrder(request(payload));
        expect(response.status).toBe(422);
        expect(await response.json()).toEqual({
          error: "validation_error",
          missing_fields: [missing],
        });
        expect(mocks.rpc).not.toHaveBeenCalled();
      }
    },
  );

  it("returns 422 validation_error without calling the database when the second item's modrator_product_id is missing", async () => {
    for (const value of [undefined, null, ""]) {
      const payload = validOrderPayload();
      payload.items = [
        { modrator_product_id: "product-1", name: "منتج 1" },
        { modrator_product_id: "product-2", name: "منتج 2" },
      ];
      (payload.items[1] as Record<string, unknown>)["modrator_product_id"] = value;

      const response = await receiveModratorOrder(request(payload));
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        error: "validation_error",
        missing_fields: ["items[1].modrator_product_id"],
      });
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  });

  it("supplies a valid ISO occurred_at when the sender omits it", async () => {
    const payload = validOrderPayload();
    delete payload.occurred_at;
    const response = await receiveModratorOrder(request(payload));
    expect(response.status).toBe(200);
    const rpcPayload = (mocks.rpc.mock.calls[0]?.[1] as { p_payload: Record<string, unknown> })
      .p_payload;
    expect(typeof rpcPayload["occurred_at"]).toBe("string");
    expect(Number.isNaN(Date.parse(rpcPayload["occurred_at"] as string))).toBe(false);
    expect(rpcPayload["occurred_at"]).toMatch(/Z$/);
  });

  it("accepts the three required conditions while optional fields are null or absent", async () => {
    const payload = validOrderPayload();
    payload.delivery_zone_id = null;
    payload.customer = {
      ...(payload.customer as Record<string, unknown>),
      alternate_phone: null,
      region: "",
      city: null,
      address: "",
      landmark: null,
    };
    payload.merchant = null;
    payload.items = [
      {
        ...(payload.items as Array<Record<string, unknown>>)[0],
        quantity: null,
        unit_price: "",
        cost_price: null,
        total_price: "",
      },
    ];
    payload.financials = {
      ...(payload.financials as Record<string, unknown>),
      items_subtotal: null,
      shipping_fee: "",
    };
    payload.notes = "";

    const response = await receiveModratorOrder(request(payload));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "apply_modrator_order_event",
      expect.objectContaining({
        p_payload: expect.objectContaining({
          event: "order.created",
          modrator_order_id: "order-1",
          idempotency_key: "event-1",
          customer: expect.objectContaining({ name: "عميل", phone: "01000000000" }),
        }),
      }),
    );
  });

  it("does not consume the success event key when processing fails", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "XX000", message: "private detail" },
    });
    const response = await receiveModratorOrder(request());
    expect(response.status).toBe(503);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        event_key: expect.stringMatching(/^failure:/),
        result: { error: "order_processing_failed", retryable: true },
      }),
      { onConflict: "user_id,installation_id,event_key", ignoreDuplicates: true },
    );
    expect(JSON.stringify(await response.json())).not.toContain("private detail");
  });

  it("accepts a valid OAuth token even when the signature does not match", async () => {
    mocks.signature.mockResolvedValue(false);
    expect((await receiveModratorOrder(request())).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalled();
  });

  it("accepts a valid OAuth token when no shared secret is configured", async () => {
    mocks.signature.mockRejectedValue(new Error("oauth_vault_secret_not_configured"));
    expect((await receiveModratorOrder(request())).status).toBe(200);
  });

  it("rejects an invalid OAuth token without writing", async () => {
    mocks.auth.mockResolvedValue({ userId: null, error: "invalid_bearer_token" });
    expect((await receiveModratorOrder(request())).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("Outbound dispatch after an inbound update", () => {
  it("dispatches the receiver's own queued events after an accepted order", async () => {
    expect((await receiveModratorOrder(request())).status).toBe(200);
    expect(mocks.dispatchBounded).toHaveBeenCalledWith("user-a");
  });

  it("never dispatches when the order is refused", async () => {
    expect(
      (await receiveModratorOrder(request(body, "22222222-2222-4222-8222-222222222222"))).status,
    ).toBe(403);
    expect(mocks.dispatchBounded).not.toHaveBeenCalled();
  });

  it("never dispatches when processing fails", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "XX000", message: "private detail" },
    });
    expect((await receiveModratorOrder(request())).status).toBe(503);
    expect(mocks.dispatchBounded).not.toHaveBeenCalled();
  });
});
