/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
const updates: Array<{ table: string; values: Record<string, unknown> }> = [];
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.rpc, from: mocks.from },
}));
vi.mock("@/lib/oauth/vault.server", () => ({
  requiredOAuthVaultSecret: vi.fn(async () => "test-webhook-secret"),
  optionalOAuthVaultSecret: vi.fn(async (name: string) =>
    name === "MODRATOR_WEBHOOK_URL" ? "https://modrator.test/webhook" : undefined,
  ),
}));

import {
  buildModratorWebhookHeaders,
  dispatchModratorOutbox,
  dispatchModratorOutboxBounded,
  getModratorOrderReference,
  isPermanentOutboxError,
  MAX_OUTBOX_ATTEMPTS,
} from "./modrator-dispatcher.server";

const installation = "44444444-4444-4444-8444-444444444444";
const secret = "test-webhook-secret";
const body = JSON.stringify({ event_type: "order.status_changed", status: "delivered" });

function dbChain(table: string) {
  const chain: any = {};
  for (const method of ["select", "eq", "in", "contains", "is", "gt", "order", "limit"])
    chain[method] = vi.fn(() => chain);
  chain.update = vi.fn((values: Record<string, unknown>) => {
    updates.push({ table, values });
    return chain;
  });
  chain.maybeSingle = vi.fn(async () => ({
    data: {
      shipping_cost: 0,
      shipping_cost_confirmed: true,
      metadata: { installation_id: installation },
    },
    error: null,
  }));
  return chain;
}

function sentBodyOf(fetchMock: any): Record<string, any> {
  const body: unknown = fetchMock.mock.calls[0]?.[1]?.body;
  return JSON.parse(String(body ?? "{}"));
}

function orderEvent(attempts = 1) {
  return {
    id: "event-1",
    user_id: "user-a",
    event_type: "order.status_changed",
    aggregate_id: "order-1",
    aggregate_type: "order",
    idempotency_key: "event-1",
    payload: { modrator_order_id: "modrator-1" },
    attempts,
    claim_token: "claim-1",
  };
}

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
  it("uses the Dafter order id returned by the outbox claim", () =>
    expect(getModratorOrderReference({ aggregate_id: "dafter-order-1" })).toEqual({
      column: "id",
      value: "dafter-order-1",
    }));
  it("falls back to the Modrator order id for older claimed events", () =>
    expect(
      getModratorOrderReference({ payload: { modrator_order_id: "modrator-order-1" } }),
    ).toEqual({ column: "modrator_order_id", value: "modrator-order-1" }));
  it("rejects an event that has no order reference", () =>
    expect(() => getModratorOrderReference({ payload: {} })).toThrow("order_reference_required"));
});

describe("Outbox error classification and delivery", () => {
  it.each([
    "modrator_http_401",
    "modrator_http_404_not_found",
    "modrator_http_422_invalid",
    "order_reference_required",
    "no_active_modrator_installation",
  ])("classifies %s as permanent", (message) => expect(isPermanentOutboxError(message)).toBe(true));
  it.each([
    "modrator_http_500",
    "modrator_http_503",
    "modrator_http_408_timeout",
    "timeout",
    "network_error",
  ])("keeps %s temporary", (message) => expect(isPermanentOutboxError(message)).toBe(false));

  beforeEach(() => {
    vi.clearAllMocks();
    updates.length = 0;
    mocks.from.mockImplementation((table: string) => dbChain(table));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 500 })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("moves permanent HTTP failures to dead_letter", async () => {
    mocks.rpc.mockResolvedValue({ data: [orderEvent()], error: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 })),
    );
    const result = await dispatchModratorOutbox("user-a");
    expect(result.deadLetter).toBe(1);
    expect(mocks.from.mock.results.at(-1)?.value.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "dead_letter", claim_token: null }),
    );
  });

  it("moves the eighth failed attempt to dead_letter", async () => {
    mocks.rpc.mockResolvedValue({ data: [orderEvent(MAX_OUTBOX_ATTEMPTS)], error: null });
    const result = await dispatchModratorOutbox("user-a");
    expect(result.deadLetter).toBe(1);
  });

  it("keeps temporary failures retryable and clears the claim token", async () => {
    mocks.rpc.mockResolvedValue({ data: [orderEvent(1)], error: null });
    const result = await dispatchModratorOutbox("user-a");
    expect(result.failed).toBe(1);
    expect(mocks.from.mock.results.at(-1)?.value.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        claim_token: null,
        next_attempt_at: expect.any(String),
      }),
    );
  });

  it("updates the order dispatch status after successful delivery", async () => {
    mocks.rpc.mockResolvedValue({ data: [orderEvent()], error: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );

    const result = await dispatchModratorOutbox("user-a");
    expect(result.delivered).toBe(1);
    expect(updates).toContainEqual({
      table: "orders",
      values: {
        dispatch_status: "update_succeeded",
        dispatch_app: "Modrator",
        dispatch_at: expect.any(String),
      },
    });
    expect(updates).toContainEqual({
      table: "integration_outbox_events",
      values: expect.objectContaining({ status: "delivered" }),
    });
  });

  it.each([
    { httpStatus: 500, outboxStatus: "failed" },
    { httpStatus: 401, outboxStatus: "dead_letter" },
  ])(
    "records failed order delivery ($httpStatus) without blocking the outbox transition",
    async ({ httpStatus, outboxStatus }) => {
      mocks.rpc.mockResolvedValue({ data: [orderEvent()], error: null });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("{}", { status: httpStatus })),
      );

      const result = await dispatchModratorOutbox("user-a");
      expect(result.failed + result.deadLetter).toBe(1);
      expect(updates).toContainEqual({
        table: "orders",
        values: {
          dispatch_status: "update_failed",
          dispatch_app: "Modrator",
          dispatch_at: expect.any(String),
        },
      });
      expect(updates).toContainEqual({
        table: "integration_outbox_events",
        values: expect.objectContaining({ status: outboxStatus }),
      });
    },
  );

  it("sends shipping_fee and shipping_cost_confirmed from the current Dafter order", async () => {
    mocks.rpc.mockResolvedValue({ data: [orderEvent()], error: null });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await dispatchModratorOutbox("user-a");
    const sentBody = sentBodyOf(fetchMock);
    expect(sentBody["shipping_fee"]).toBe(0);
    expect(sentBody["shipping_cost_confirmed"]).toBe(true);
  });

  it.each(["order.updated", "order.status_changed"])(
    "sends %s payloads carrying all 11 statuses and shipping fields",
    async (eventType) => {
      const statuses = [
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
      ];
      for (const status of statuses) {
        vi.clearAllMocks();
        updates.length = 0;
        mocks.from.mockImplementation((table: string) => dbChain(table));
        mocks.rpc.mockResolvedValue({
          data: [
            {
              ...orderEvent(),
              event_type: eventType,
              payload: {
                modrator_order_id: "modrator-1",
                status,
                shipping_fee: 25,
                shipping_cost_confirmed: true,
                financials: { shipping_fee: 25, shipping_cost_confirmed: true },
              },
            },
          ],
          error: null,
        });
        const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
        vi.stubGlobal("fetch", fetchMock);
        await dispatchModratorOutbox("user-a");
        const sentBody = sentBodyOf(fetchMock);
        expect(sentBody["status"]).toBe(status);
        expect(sentBody["event_type"]).toBe(eventType);
        expect(sentBody["shipping_fee"]).toBe(0);
        expect(sentBody["shipping_cost_confirmed"]).toBe(true);
        expect(sentBody["financials"]["shipping_fee"]).toBe(0);
        expect(sentBody["financials"]["shipping_cost_confirmed"]).toBe(true);
      }
    },
  );

  it("passes redirect error and an abort signal to fetch", async () => {
    mocks.rpc.mockResolvedValue({ data: [orderEvent()], error: null });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await dispatchModratorOutbox("user-a");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://modrator.test/webhook",
      expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }),
    );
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
