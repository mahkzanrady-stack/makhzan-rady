import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("@/lib/oauth/vault.server", () => ({
  requiredOAuthVaultSecret: vi.fn(async () => "test-webhook-secret"),
}));

import {
  buildModratorWebhookHeaders,
  dispatchModratorOutboxBounded,
  getModratorOrderReference,
} from "./modrator-dispatcher.server";

const installation = "44444444-4444-4444-8444-444444444444";
const secret = "test-webhook-secret";
const body = JSON.stringify({ event_type: "order.status_changed", status: "delivered" });

describe("Modrator outbound webhook headers", () => {
  it("signs the exact bytes and carries the idempotency key", async () => {
    const headers = await buildModratorWebhookHeaders({ secret, body, idempotencyKey: "event-1" });
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["idempotency-key"]).toBe("event-1");
    expect(headers["x-modrator-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("binds every delivery to the installation that owns it", async () => {
    const headers = await buildModratorWebhookHeaders({
      secret,
      body,
      idempotencyKey: "event-1",
      installationId: installation,
    });
    expect(headers["x-dafter-installation-id"]).toBe(installation);
  });

  it("omits the installation header when the event has no binding", async () => {
    const headers = await buildModratorWebhookHeaders({ secret, body, idempotencyKey: "event-1" });
    expect("x-dafter-installation-id" in headers).toBe(false);
  });

  it("rejects a tampered body with a different signature", async () => {
    const signed = await buildModratorWebhookHeaders({ secret, body, idempotencyKey: "event-1" });
    const tampered = await buildModratorWebhookHeaders({
      secret,
      body: body.replace("delivered", "cancelled"),
      idempotencyKey: "event-1",
    });
    expect(tampered["x-modrator-signature"]).not.toBe(signed["x-modrator-signature"]);
  });

  it("rejects a signature made with another secret", async () => {
    const mine = await buildModratorWebhookHeaders({ secret, body, idempotencyKey: "event-1" });
    const other = await buildModratorWebhookHeaders({
      secret: "another-workspace-secret",
      body,
      idempotencyKey: "event-1",
    });
    expect(other["x-modrator-signature"]).not.toBe(mine["x-modrator-signature"]);
  });
});

describe("Modrator order references", () => {
  it("uses the Dafter order id returned by the outbox claim", () => {
    expect(getModratorOrderReference({ aggregate_id: "dafter-order-1" })).toEqual({
      column: "id",
      value: "dafter-order-1",
    });
  });

  it("falls back to the Modrator order id for older claimed events", () => {
    expect(getModratorOrderReference({ payload: { modrator_order_id: "modrator-order-1" } })).toEqual({
      column: "modrator_order_id",
      value: "modrator-order-1",
    });
  });

  it("rejects an event that has no order reference", () => {
    expect(() => getModratorOrderReference({ payload: {} })).toThrow("order_reference_required");
  });
});

describe("Bounded outbox delivery", () => {
  it("never lets a delivery failure reach the caller", async () => {
    mocks.rpc.mockRejectedValue(new Error("database is down"));
    await expect(dispatchModratorOutboxBounded("user-a")).resolves.toBeUndefined();
  });

  it("returns inside its own budget when delivery hangs", async () => {
    mocks.rpc.mockReturnValue(new Promise(() => undefined));
    const started = Date.now();
    await dispatchModratorOutboxBounded("user-a", 10, 50);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
