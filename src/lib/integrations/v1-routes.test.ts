/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
const upserts: Array<{ table: string; row: Record<string, unknown> }> = [];

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("@/lib/oauth/crypto.server", () => ({
  sha256Hex: vi.fn(async (v: string) => {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }),
}));
vi.mock("@/lib/oauth/system-auth.server", () => ({
  isAuthorizedSystemRequest: vi.fn(async () => false),
}));
vi.mock("@/lib/integrations/integration-dispatcher.server", () => ({
  dispatchIntegrationOutboxEvents: vi.fn(async () => ({
    claimed: 0,
    delivered: 0,
    failed: 0,
    deadLetter: 0,
  })),
  dispatchAllIntegrationOutboxEvents: vi.fn(async () => ({})),
}));

import { Route as OrdersRoute } from "@/routes/api/public/integrations/v1/orders";
import { Route as InventoryRoute } from "@/routes/api/public/integrations/v1/inventory";
import { Route as DeliveryCatalogRoute } from "@/routes/api/public/integrations/v1/delivery-catalog";
import { Route as MerchantsEventsRoute } from "@/routes/api/public/integrations/v1/merchants/events";
import { Route as InventoryEventsRoute } from "@/routes/api/public/integrations/v1/inventory/events";
import { Route as BalancesEventsRoute } from "@/routes/api/public/integrations/v1/balances/events";
import { Route as CommissionsEventsRoute } from "@/routes/api/public/integrations/v1/commissions/events";
import { Route as DispatchRoute } from "@/routes/api/public/integrations/v1/dispatch";

type Row = Record<string, unknown>;

function makeChain(table: string, db: Record<string, Row[]>) {
  const rows = db[table] ?? [];
  const filters: Array<{ col: string; op: string; val: unknown }> = [];
  let insertRow: Row | null = null;
  let upsertRow: Row | null = null;
  let orderSpec: { col: string; asc: boolean } | null = null;
  let rangeSpec: [number, number] | null = null;

  const applyFilters = (input: Row[]) =>
    input.filter((r) =>
      filters.every((f) => {
        if (f.op === "eq") return r[f.col] === f.val;
        if (f.op === "is") return r[f.col] === f.val;
        if (f.op === "in") return (f.val as unknown[]).includes(r[f.col]);
        if (f.op === "gte") return String(r[f.col] ?? "") >= String(f.val);
        return true;
      }),
    );

  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn((col: string, val: unknown) => {
      filters.push({ col, op: "eq", val });
      return chain;
    }),
    is: vi.fn((col: string, val: unknown) => {
      filters.push({ col, op: "is", val });
      return chain;
    }),
    in: vi.fn((col: string, val: unknown[]) => {
      filters.push({ col, op: "in", val });
      return chain;
    }),
    gte: vi.fn((col: string, val: unknown) => {
      filters.push({ col, op: "gte", val });
      return chain;
    }),
    order: vi.fn((col: string, opts?: { ascending?: boolean }) => {
      orderSpec = { col, asc: opts?.ascending ?? true };
      return chain;
    }),
    range: vi.fn((from: number, to: number) => {
      rangeSpec = [from, to];
      return chain;
    }),
    limit: vi.fn(() => chain),
    insert: vi.fn((row: Row) => {
      insertRow = row;
      inserts.push({ table, row });
      return chain;
    }),
    upsert: vi.fn((row: Row) => {
      upsertRow = row;
      upserts.push({ table, row });
      return chain;
    }),
    update: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: applyFilters(rows)[0] ?? null, error: null })),
    single: vi.fn(async () => {
      if (insertRow) return { data: { id: `${table}-row-1`, ...insertRow }, error: null };
      if (upsertRow) return { data: { id: `${table}-row-1`, ...upsertRow }, error: null };
      const found = applyFilters(rows)[0] ?? null;
      return { data: found, error: found ? null : { message: "no rows" } };
    }),
    then: (resolve: any, reject: any) => {
      if (insertRow || upsertRow) {
        return Promise.resolve({ data: null, error: null, count: null }).then(resolve, reject);
      }
      let out = applyFilters(rows);
      if (orderSpec) {
        const { col, asc } = orderSpec;
        out = [...out].sort((a, b) =>
          asc
            ? String(a[col] ?? "").localeCompare(String(b[col] ?? ""))
            : String(b[col] ?? "").localeCompare(String(a[col] ?? "")),
        );
      }
      const total = out.length;
      if (rangeSpec) out = out.slice(rangeSpec[0], rangeSpec[1] + 1);
      return Promise.resolve({ data: out, count: total, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const USER = "user-1";
const CLIENT = "client-1";
const INSTALLATION = "inst-1";
const APP_ID = "app-1";

function baseDb(extra: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    oauth_server_tokens: [
      {
        id: "tok-1",
        client_id: CLIENT,
        user_id: USER,
        // sha256("secret-token") — must match the mocked sha256Hex above.
        access_token_hash:
          "930bbdc51b6aed5c2a5678fd6e28dee7a05e8a4b643cfc0b4427c3efb86c0d94",
        scopes: [
          "user:profile",
          "delivery_catalog:read",
          "orders:read",
          "orders:write",
          "inventory:read",
          "inventory:write",
          "merchants:write",
          "balances:write",
          "commissions:write",
        ],
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        revoked_at: null,
        installation_id: INSTALLATION,
      },
    ],
    oauth_server_clients: [{ id: CLIENT, is_active: true }],
    integration_installations: [
      {
        installation_id: INSTALLATION,
        user_id: USER,
        client_id: CLIENT,
        environment: "live",
        status: "active",
        app_id: APP_ID,
      },
    ],
    integration_apps: [{ id: APP_ID, slug: "kassebni", is_active: true }],
    integration_inbox_events: [],
    integration_merchants: [],
    integration_commissions: [],
    integration_merchant_balances: [],
    merchant_inventory_balances: [],
    merchant_inventory_ledger: [],
    integration_outbox_events: [],
    products: [{ id: "prod-1", user_id: USER, modrator_product_id: "mod-prod-1" }],
    product_variants: [],
    orders: [
      {
        id: "order-1",
        user_id: USER,
        order_no: 101,
        order_reference: "MOD-1042",
        modrator_order_id: "mod-order-1",
        status: "delivered",
        return_state: null,
        shipping_cost: 30,
        shipping_cost_confirmed: true,
        updated_at: "2026-12-27T01:00:00Z",
      },
    ],
    order_items: [],
    order_operating_costs: [],
    governorates: [
      { id: "gov-1", name: "Cairo", is_active: true, sync_version: 1, updated_at: "2026-12-27T01:00:00Z" },
    ],
    delivery_zones: [
      { id: "zone-1", name: "Nasr City", governorate_id: "gov-1", is_active: true, sync_version: 1, updated_at: "2026-12-27T01:00:00Z", user_id: USER },
    ],
    ...extra,
  };
}

function setupDb(db: Record<string, Row[]>) {
  mocks.from.mockImplementation((table: string) => makeChain(table, db));
  mocks.rpc.mockImplementation(async (fn: string, args: any) => {
    if (fn === "get_order_canonical_status") {
      const map: Record<string, string> = {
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
      };
      const effective =
        args.p_return_state === "pending_full"
          ? "returned_full"
          : args.p_return_state === "pending_partial"
            ? "returned_partial"
            : args.p_status;
      return { data: map[effective] ?? null, error: null };
    }
    return { data: null, error: null };
  });
}

function handler(route: any, method: string) {
  const fn = route.options?.server?.handlers?.[method];
  if (!fn) throw new Error(`no ${method} handler on route`);
  return (request: Request) => fn({ request });
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: "Bearer secret-token", ...extra };
}

function postReq(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders(headers) },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  inserts.length = 0;
  upserts.length = 0;
  setupDb(baseDb());
});

describe("v1 routes (real handlers): auth & headers", () => {
  it("orders GET rejects missing bearer with 401 and no-store", async () => {
    const res = await handler(OrdersRoute, "GET")(
      new Request("https://dafter.test/api/public/integrations/v1/orders"),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    await expect(res.json()).resolves.toMatchObject({ error: "invalid_bearer_token" });
  });

  it("orders GET returns orders with canonical status from the DB RPC", async () => {
    setupDb(
      baseDb({
        order_operating_costs: [
          {
            order_id: "order-1",
            user_id: USER,
            expected_total: 90,
            actual_total: 110,
            is_confirmed: false,
            currency: "EGP",
            breakdown: { shipping: 60, courier_fee: 50 },
            version: 2,
          },
        ],
      }),
    );
    const res = await handler(OrdersRoute, "GET")(
      new Request("https://dafter.test/api/public/integrations/v1/orders", {
        headers: authHeaders(),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.orders).toHaveLength(1);
    expect(body.orders[0].canonical_status).toBe("delivered");
    expect(body.orders[0]).toMatchObject({ order_no: 101, order_reference: "MOD-1042" });
    expect(body.total).toBe(1);
    expect(body.orders[0].operating_cost.total_operating_cost).toBe(
      body.orders[0].operating_cost.actual_total,
    );
    expect(body.orders[0].operating_cost).toMatchObject({
      expected_total: 90,
      actual_total: 110,
      is_confirmed: false,
      currency: "EGP",
      breakdown: { shipping: 60, courier_fee: 50 },
      version: 2,
    });
  });
});

describe("v1 routes (real handlers): events", () => {
  it("merchants/events trader.upserted upserts and records inbox", async () => {
    const res = await handler(MerchantsEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/merchants/events",
        { event: "trader.upserted", trader_external_id: "trader-9", name: "Trader Nine" },
        { "idempotency-key": "mk-1" },
      ),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ trader_external_id: "trader-9" });
    expect(upserts.some((u) => u.table === "integration_merchants")).toBe(true);
    expect(inserts.some((i) => i.table === "integration_inbox_events")).toBe(true);
  });

  it("merchants/events returns 409 on idempotency payload conflict", async () => {
    setupDb(
      baseDb({
        integration_inbox_events: [
          {
            user_id: USER,
            installation_id: INSTALLATION,
            event_key: "mk-1",
            payload_hash: "different-hash",
            result: {},
          },
        ],
      }),
    );
    const res = await handler(MerchantsEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/merchants/events",
        { event: "trader.upserted", trader_external_id: "trader-9", name: "Trader Nine" },
        { "idempotency-key": "mk-1" },
      ),
    );
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "idempotency_payload_conflict",
    });
  });

  it("inventory/events inventory.added writes ledger and returns remaining qty", async () => {
    setupDb(
      baseDb({
        integration_merchants: [
          {
            id: "merchant-1",
            user_id: USER,
            app_slug: "kassebni",
            installation_id: INSTALLATION,
            environment: "live",
            trader_external_id: "trader-9",
          },
        ],
        merchant_inventory_balances: [
          {
            user_id: USER,
            app_slug: "kassebni",
            installation_id: INSTALLATION,
            environment: "live",
            merchant_id: "merchant-1",
            product_id: "prod-1",
            variant_id: null,
            location_code: "warehouse",
            remaining_qty: 15,
          },
        ],
      }),
    );
    const res = await handler(InventoryEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/inventory/events",
        {
          event: "inventory.added",
          trader_external_id: "trader-9",
          location_code: "warehouse",
          quantity: 10,
          modrator_product_id: "mod-prod-1",
        },
        { "idempotency-key": "ik-1" },
      ),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ remaining_qty: 15 });
    expect(inserts.some((i) => i.table === "merchant_inventory_ledger")).toBe(true);
  });

  it("inventory/events rejects unknown variant with 422 variant_mapping_not_found", async () => {
    setupDb(
      baseDb({
        integration_merchants: [
          {
            id: "merchant-1",
            user_id: USER,
            app_slug: "kassebni",
            installation_id: INSTALLATION,
            environment: "live",
            trader_external_id: "trader-9",
          },
        ],
      }),
    );
    const res = await handler(InventoryEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/inventory/events",
        {
          event: "inventory.added",
          trader_external_id: "trader-9",
          location_code: "warehouse",
          quantity: 10,
          modrator_product_id: "mod-prod-1",
          modrator_variant_id: "mod-var-missing",
        },
        { "idempotency-key": "ik-2" },
      ),
    );
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({
      error: "variant_mapping_not_found",
    });
  });

  it("balances/events trader.balance_updated upserts the mirror", async () => {
    setupDb(
      baseDb({
        integration_merchants: [
          {
            id: "merchant-1",
            user_id: USER,
            app_slug: "kassebni",
            installation_id: INSTALLATION,
            environment: "live",
            trader_external_id: "trader-9",
          },
        ],
      }),
    );
    const res = await handler(BalancesEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/balances/events",
        {
          event: "trader.balance_updated",
          trader_external_id: "trader-9",
          as_of: "2026-12-27T11:00:00.000Z",
          available: 100,
        },
        { "idempotency-key": "bk-1" },
      ),
    );
    expect(res.status).toBe(200);
    expect(upserts.some((u) => u.table === "integration_merchant_balances")).toBe(true);
  });

  it("commissions/events commission.accrued upserts with verified order", async () => {
    const res = await handler(CommissionsEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/commissions/events",
        {
          event: "commission.accrued",
          external_fee_id: "fee-1",
          amount: 25,
          dafter_order_id: "order-1",
        },
        { "idempotency-key": "ck-1" },
      ),
    );
    expect(res.status).toBe(200);
    const row = upserts.find((u) => u.table === "integration_commissions")?.row;
    expect(row?.["order_id"]).toBe("order-1");
  });

  it("commissions/events rejects a foreign dafter_order_id with 422", async () => {
    const res = await handler(CommissionsEventsRoute, "POST")(
      postReq(
        "https://dafter.test/api/public/integrations/v1/commissions/events",
        {
          event: "commission.accrued",
          external_fee_id: "fee-1",
          amount: 25,
          dafter_order_id: "order-foreign",
        },
        { "idempotency-key": "ck-2" },
      ),
    );
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({
      error: "order_mapping_not_found",
    });
  });

  it("events routes require an idempotency key", async () => {
    const res = await handler(MerchantsEventsRoute, "POST")(
      postReq("https://dafter.test/api/public/integrations/v1/merchants/events", {
        event: "trader.upserted",
        trader_external_id: "t1",
        name: "T",
      }),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: "missing_idempotency_key",
    });
  });

  it("events routes enforce the 1MB body limit with 413", async () => {
    const big = "x".repeat(1_000_001);
    const req = new Request(
      "https://dafter.test/api/public/integrations/v1/merchants/events",
      {
        method: "POST",
        headers: authHeaders({ "idempotency-key": "big-1" }),
        body: big,
      },
    );
    const res = await handler(MerchantsEventsRoute, "POST")(req);
    expect(res.status).toBe(413);
  });
});

describe("v1 routes (real handlers): reads & dispatch", () => {
  it("inventory GET returns balances for the installation", async () => {
    setupDb(
      baseDb({
        merchant_inventory_balances: [
          {
            user_id: USER,
            app_slug: "kassebni",
            installation_id: INSTALLATION,
            environment: "live",
            merchant_id: "merchant-1",
            product_id: "prod-1",
            variant_id: null,
            location_code: "warehouse",
            remaining_qty: 12,
          },
        ],
        integration_merchants: [
          { id: "merchant-1", user_id: USER, trader_external_id: "trader-9" },
        ],
      }),
    );
    const res = await handler(InventoryRoute, "GET")(
      new Request("https://dafter.test/api/public/integrations/v1/inventory", {
        headers: authHeaders(),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.balances).toHaveLength(1);
    expect(body.balances[0].remaining_qty).toBe(12);
  });

  it("delivery-catalog GET returns governorates and zones", async () => {
    const res = await handler(DeliveryCatalogRoute, "GET")(
      new Request("https://dafter.test/api/public/integrations/v1/delivery-catalog", {
        headers: authHeaders(),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.governorates).toHaveLength(1);
    expect(body.delivery_zones).toHaveLength(1);
  });

  it("dispatch POST rejects unknown bearer with 401", async () => {
    const res = await handler(DispatchRoute, "POST")(
      new Request("https://dafter.test/api/public/integrations/v1/dispatch?app=kassebni", {
        method: "POST",
        headers: { authorization: "Bearer unknown-token" },
      }),
    );
    expect(res.status).toBe(401);
  });
});
