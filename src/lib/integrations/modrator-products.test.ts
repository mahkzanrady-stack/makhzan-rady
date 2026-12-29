import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  auth: vi.fn(),
  dispatchKassebni: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.rpc },
}));
vi.mock("./modrator-auth.server", () => ({ authenticateModratorRequest: mocks.auth }));
vi.mock("./integration-dispatcher.server", () => ({
  dispatchIntegrationOutboxEvents: mocks.dispatchKassebni,
}));

import { receiveModratorProduct } from "./modrator-products.server";

const installation = "11111111-1111-4111-8111-111111111111";

function request(payload: unknown, installationId = installation) {
  return new Request("https://dafter.test/api/public/integrations/modrator/products", {
    method: "POST",
    headers: {
      authorization: "Bearer test-token-not-a-real-token",
      "x-dafter-installation-id": installationId,
      "idempotency-key": "product-event-1",
    },
    body: JSON.stringify(payload),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ userId: "user-a", installationId: installation, error: null });
  mocks.rpc.mockResolvedValue({
    data: { product_id: "product-row-1", created: true, http_status: 201 },
    error: null,
  });
  mocks.dispatchKassebni.mockResolvedValue({
    claimed: 1,
    delivered: 1,
    failed: 0,
    deadLetter: 0,
  });
});

describe("Modrator product receiver", () => {
  it("authenticates with products:write and passes image_url and purchase_price to the atomic upsert", async () => {
    const response = await receiveModratorProduct(
      request({
        event: "product.created",
        modrator_product_id: "mod-product-1",
        name: "منتج",
        image_url: "https://cdn.example.test/product.png",
        purchase_price: 28.5,
      }),
    );

    expect(response.status).toBe(201);
    expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), "products:write");
    expect(mocks.rpc).toHaveBeenCalledWith(
      "apply_modrator_product_event",
      expect.objectContaining({
        p_user_id: "user-a",
        p_installation_id: installation,
        p_payload: expect.objectContaining({
          event: "product.created",
          modrator_product_id: "mod-product-1",
          name: "منتج",
          image_url: "https://cdn.example.test/product.png",
          purchase_price: 28.5,
          idempotency_key: "product-event-1",
        }),
      }),
    );
    expect(mocks.dispatchKassebni).toHaveBeenCalledWith({
      appSlug: "kassebni",
      userId: "user-a",
    });
  });

  it("uses a deterministic idempotency key when neither header nor body key is supplied", async () => {
    const response = await receiveModratorProduct(
      new Request("https://dafter.test/api/public/integrations/modrator/products", {
        method: "POST",
        headers: {
          authorization: "Bearer test-token-not-a-real-token",
          "x-dafter-installation-id": installation,
        },
        body: JSON.stringify({
          event: "product.updated",
          modrator_product_id: "mod-product-1",
        }),
      }),
    );

    expect(response.status).toBe(201);
    const payload = (mocks.rpc.mock.calls[0]?.[1] as { p_payload: Record<string, unknown> })
      .p_payload;
    expect(payload["idempotency_key"]).toMatch(/^auto:[0-9a-f]{64}$/);
    expect(payload).not.toHaveProperty("name");
    expect(payload).not.toHaveProperty("image_url");
    expect(payload).not.toHaveProperty("purchase_price");
  });

  it("rejects a negative purchase price before the database write", async () => {
    const response = await receiveModratorProduct(
      request({
        event: "product.updated",
        modrator_product_id: "mod-product-1",
        name: "منتج",
        purchase_price: -1,
      }),
    );

    expect(response.status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.dispatchKassebni).not.toHaveBeenCalled();
  });

  it("rejects a mismatched installation before writing", async () => {
    const response = await receiveModratorProduct(
      request(
        {
          event: "product.created",
          modrator_product_id: "mod-product-1",
          name: "منتج",
        },
        "22222222-2222-4222-8222-222222222222",
      ),
    );

    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not dispatch Kassebni when the database rejects the event", async () => {
    mocks.rpc.mockResolvedValue({
      data: { error: "product_name_conflict", http_status: 409 },
      error: null,
    });
    const response = await receiveModratorProduct(
      request({
        event: "product.created",
        modrator_product_id: "mod-product-1",
        name: "منتج",
      }),
    );

    expect(response.status).toBe(409);
    expect(mocks.dispatchKassebni).not.toHaveBeenCalled();
  });
});
