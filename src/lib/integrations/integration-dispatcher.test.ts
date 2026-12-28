/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), secretAvailable: true }));
const updates: Array<{ table: string; values: Record<string, unknown> }> = [];

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.rpc, from: mocks.from },
}));
vi.mock("@/lib/oauth/vault.server", () => ({
  optionalOAuthVaultSecret: vi.fn(async (name: string) => {
    if (name === "KASSEBNI_WEBHOOK_URL") return "https://kassebni.test/webhook";
    if (name === "KASSEBNI_WEBHOOK_SECRET") return mocks.secretAvailable ? "test-secret" : undefined;
    return undefined;
  }),
}));

import {
  dispatchIntegrationOutboxEvents,
  isPermanentOutboxError,
  nextAttemptDelay,
  MAX_OUTBOX_ATTEMPTS,
} from "./integration-dispatcher.server";

function dbChain(table: string) {
  const chain: any = {};
  for (const m of ["select", "eq", "in", "is", "gt", "order", "limit", "range"])
    chain[m] = vi.fn(() => chain);
  chain.update = vi.fn((values: Record<string, unknown>) => {
    updates.push({ table, values });
    return chain;
  });
  chain.maybeSingle = vi.fn(async () => ({
    data: {
      slug: "kassebni",
      webhook_secret_name: "KASSEBNI_WEBHOOK_SECRET",
      origin_secret_name: "KASSEBNI_APP_ORIGIN",
      signature_header: "x-dafter-signature",
    },
    error: null,
  }));
  chain.then = (resolve: any, reject: any) =>
    Promise.resolve({ data: [], error: null }).then(resolve, reject);
  return chain;
}

function claimedEvent(attempts = 1) {
  return {
    id: "evt-1",
    user_id: "user-1",
    event_type: "inventory.remaining_warehouse",
    aggregate_id: "prod-1",
    aggregate_type: "inventory",
    app_slug: "kassebni",
    installation_id: "inst-1",
    environment: "live",
    idempotency_key: "inv:1",
    payload: { remaining_qty: 5 },
    attempts,
    status: "processing",
    claim_token: "claim-1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.secretAvailable = true;
  updates.length = 0;
  mocks.from.mockImplementation((table: string) => dbChain(table));
  mocks.rpc.mockImplementation(async (fn: string) => {
    if (fn === "claim_integration_outbox_events")
      return { data: [claimedEvent()], error: null };
    return { data: null, error: null };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generic dispatcher: app separation", () => {
  it("never sends Kassebni without a Vault secret and keeps it retryable", async () => {
    mocks.secretAvailable = false;
    const fetchMock = vi.fn(async () => new Response("must not send", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await dispatchIntegrationOutboxEvents({ appSlug: "kassebni" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(result.deadLetter).toBe(0);
    expect(updates).toContainEqual({
      table: "integration_outbox_events",
      values: expect.objectContaining({
        status: "failed",
        last_error: "webhook_secret_unavailable",
        next_attempt_at: expect.any(String),
      }),
    });
  });

  it("never calls retry_modrator_outbox_events on failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );
    const result = await dispatchIntegrationOutboxEvents({ appSlug: "kassebni" });
    expect(result.failed).toBe(1);
    const rpcNames = mocks.rpc.mock.calls.map((c: any[]) => c[0]);
    expect(rpcNames).not.toContain("retry_modrator_outbox_events");
    expect(rpcNames).toContain("claim_integration_outbox_events");
  });

  it("marks transient failures as failed with backoff next_attempt_at", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );
    await dispatchIntegrationOutboxEvents({ appSlug: "kassebni" });
    const failed = updates.find((u) => u.values["status"] === "failed");
    expect(failed).toBeTruthy();
    expect(String(failed?.values["last_error"])).toContain("http_500");
    const next = new Date(String(failed?.values["next_attempt_at"])).getTime();
    expect(next - Date.now()).toBeGreaterThan(30_000);
    expect(next - Date.now()).toBeLessThanOrEqual(65_000);
  });

  it("sends permanent HTTP errors straight to dead_letter", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad", { status: 422 })),
    );
    const result = await dispatchIntegrationOutboxEvents({ appSlug: "kassebni" });
    expect(result.deadLetter).toBe(1);
    expect(updates.some((u) => u.values["status"] === "dead_letter")).toBe(true);
  });

  it("sends exhausted attempts (8) to dead_letter even on transient errors", async () => {
    mocks.rpc.mockImplementation(async (fn: string) =>
      fn === "claim_integration_outbox_events"
        ? { data: [claimedEvent(8)], error: null }
        : { data: null, error: null },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );
    const result = await dispatchIntegrationOutboxEvents({ appSlug: "kassebni" });
    expect(result.deadLetter).toBe(1);
  });

  it("delivers and signs the payload with HMAC + app headers on success", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await dispatchIntegrationOutboxEvents({ appSlug: "kassebni" });
    expect(result.delivered).toBe(1);
    expect(updates.some((u) => u.values["status"] === "delivered")).toBe(true);
    const [, init] = fetchMock.mock.calls[0] as any[];
    expect(init.headers["x-dafter-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(init.headers["x-integration-app"]).toBe("kassebni");
    expect(init.headers["idempotency-key"]).toBe("inv:1");
    expect(init.redirect).toBe("error");
  });
});

describe("generic dispatcher: retry policy constants", () => {
  it("caps attempts at 8", () => {
    expect(MAX_OUTBOX_ATTEMPTS).toBe(8);
  });

  it("backs off 60s -> 5m -> 15m", () => {
    expect(nextAttemptDelay(1)).toBe("60 seconds");
    expect(nextAttemptDelay(2)).toBe("5 minutes");
    expect(nextAttemptDelay(5)).toBe("15 minutes");
  });

  it("treats 400/401/403/404/422 and linkage errors as permanent", () => {
    for (const status of [400, 401, 403, 404, 422]) {
      expect(isPermanentOutboxError(status, "")).toBe(true);
    }
    expect(isPermanentOutboxError(500, "boom")).toBe(false);
    expect(isPermanentOutboxError(null, "environment_mismatch")).toBe(true);
    expect(isPermanentOutboxError(null, "product_mapping_not_found")).toBe(true);
  });
});
