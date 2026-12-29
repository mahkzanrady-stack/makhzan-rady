/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
const upserts: Array<{ table: string; row: Record<string, unknown> }> = [];

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));

import { handleInventoryAdded } from "./v1-inventory-events.server";
import { handleCommissionEvent } from "./v1-commissions.server";
import { handleTraderBalanceUpdated } from "./v1-balances.server";
import { handleOrderTraderAssigned, handleTraderUpserted } from "./v1-merchants.server";
import { listV1Orders } from "./v1-orders.server";
import { listV1Inventory } from "./v1-inventory.server";
import type { IntegrationAuthContext } from "./integration-auth.server";

const AUTH: IntegrationAuthContext = {
  userId: "user-1",
  clientId: "client-1",
  appSlug: "kassebni",
  installationId: "inst-1",
  environment: "live",
  scopes: ["inventory:write", "commissions:write", "balances:write", "merchants:write"],
};

type Row = Record<string, unknown>;

function makeChain(table: string, db: Record<string, Row[]>) {
  const rows = db[table] ?? [];
  const filters: Array<{ col: string; op: string; val: unknown }> = [];
  let singleMode: "maybeSingle" | "single" | null = null;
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

  const resolveList = () => {
    let out = applyFilters(rows);
    if (orderSpec) {
      const { col, asc } = orderSpec;
      out = [...out].sort((a, b) =>
        asc
          ? String(a[col] ?? "").localeCompare(String(b[col] ?? ""))
          : String(b[col] ?? "").localeCompare(String(a[col] ?? "")),
      );
    }
    if (rangeSpec) out = out.slice(rangeSpec[0], rangeSpec[1] + 1);
    return { data: out, count: out.length, error: null };
  };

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
    maybeSingle: vi.fn(async () => {
      singleMode = "maybeSingle";
      void singleMode;
      const found = applyFilters(rows)[0] ?? null;
      return { data: found, error: null };
    }),
    single: vi.fn(async () => {
      if (insertRow) return { data: { id: `${table}-row-1`, ...insertRow }, error: null };
      if (upsertRow) return { data: { id: `${table}-row-1`, ...upsertRow }, error: null };
      const found = applyFilters(rows)[0] ?? null;
      return { data: found, error: found ? null : { message: "no rows" } };
    }),
    then: (resolve: any, reject: any) => {
      if (insertRow || upsertRow) {
        return Promise.resolve({ data: null, error: null, count: null }).then(
          resolve,
          reject,
        );
      }
      return Promise.resolve(resolveList()).then(resolve, reject);
    },
  };
  return chain;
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

beforeEach(() => {
  vi.clearAllMocks();
  inserts.length = 0;
  upserts.length = 0;
});

const baseInventoryBody = {
  trader_external_id: "trader-9",
  location_code: "warehouse",
  quantity: 10,
  modrator_product_id: "mod-prod-1",
};

function inventoryDb(extra: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    products: [
      { id: "prod-1", user_id: "user-1", modrator_product_id: "mod-prod-1" },
    ],
    integration_merchants: [
      {
        id: "merchant-1",
        user_id: "user-1",
        app_slug: "kassebni",
        installation_id: "inst-1",
        environment: "live",
        trader_external_id: "trader-9",
      },
    ],
    product_variants: [
      { id: "var-1", user_id: "user-1", product_id: "prod-1", modrator_variant_id: "mod-var-1" },
    ],
    merchant_inventory_balances: [],
    orders: [{ id: "order-1", user_id: "user-1" }],
    ...extra,
  };
}

describe("handleInventoryAdded (real handler)", () => {
  it("records the ledger row and returns the variant-scoped remaining balance", async () => {
    setupDb(
      inventoryDb({
        merchant_inventory_balances: [
          {
            user_id: "user-1",
            app_slug: "kassebni",
            installation_id: "inst-1",
            environment: "live",
            merchant_id: "merchant-1",
            product_id: "prod-1",
            variant_id: "var-1",
            location_code: "warehouse",
            remaining_qty: 42,
          },
          {
            user_id: "user-1",
            app_slug: "kassebni",
            installation_id: "inst-1",
            environment: "live",
            merchant_id: "merchant-1",
            product_id: "prod-1",
            variant_id: "var-OTHER",
            location_code: "warehouse",
            remaining_qty: 7,
          },
        ],
      }),
    );
    const r = await handleInventoryAdded({
      auth: AUTH,
      body: { ...baseInventoryBody, modrator_variant_id: "mod-var-1" },
      idempotencyKey: "inv-key-1",
    });
    expect(r.status).toBe(200);
    expect(r.payload["remaining_qty"]).toBe(42);
    const ledger = inserts.find((i) => i.table === "merchant_inventory_ledger");
    expect(ledger?.row["variant_id"]).toBe("var-1");
  });

  it("rejects an unknown variant instead of silently downgrading to null", async () => {
    setupDb(inventoryDb());
    const r = await handleInventoryAdded({
      auth: AUTH,
      body: { ...baseInventoryBody, modrator_variant_id: "mod-var-missing" },
      idempotencyKey: "inv-key-2",
    });
    expect(r.status).toBe(422);
    expect(r.payload["error"]).toBe("variant_mapping_not_found");
    expect(inserts.some((i) => i.table === "merchant_inventory_ledger")).toBe(false);
  });

  it("rejects a variant that belongs to another product", async () => {
    setupDb(
      inventoryDb({
        product_variants: [
          { id: "var-9", user_id: "user-1", product_id: "prod-OTHER", modrator_variant_id: "mod-var-9" },
        ],
      }),
    );
    const r = await handleInventoryAdded({
      auth: AUTH,
      body: { ...baseInventoryBody, dafter_variant_id: "var-9" },
      idempotencyKey: "inv-key-3",
    });
    expect(r.status).toBe(422);
    expect(r.payload["error"]).toBe("variant_mapping_not_found");
  });

  it("rejects reference_order_id owned by another user", async () => {
    setupDb(inventoryDb());
    const r = await handleInventoryAdded({
      auth: AUTH,
      body: { ...baseInventoryBody, reference_order_id: "order-foreign" },
      idempotencyKey: "inv-key-4",
    });
    expect(r.status).toBe(422);
    expect(r.payload["error"]).toBe("order_mapping_not_found");
    expect(inserts.some((i) => i.table === "merchant_inventory_ledger")).toBe(false);
  });

  it("accepts a reference_order_id owned by the authenticated user", async () => {
    setupDb(inventoryDb());
    const r = await handleInventoryAdded({
      auth: AUTH,
      body: { ...baseInventoryBody, reference_order_id: "order-1" },
      idempotencyKey: "inv-key-5",
    });
    expect(r.status).toBe(200);
    const ledger = inserts.find((i) => i.table === "merchant_inventory_ledger");
    expect(ledger?.row["reference_order_id"]).toBe("order-1");
  });

  it("matches products by ID only and returns 422 product_mapping_not_found otherwise", async () => {
    setupDb(inventoryDb());
    const r = await handleInventoryAdded({
      auth: AUTH,
      body: { ...baseInventoryBody, modrator_product_id: "unknown", name: "Shirt" },
      idempotencyKey: "inv-key-6",
    });
    expect(r.status).toBe(422);
    expect(r.payload["error"]).toBe("product_mapping_not_found");
  });
});

describe("handleCommissionEvent (real handler)", () => {
  function commissionDb(extra: Record<string, Row[]> = {}): Record<string, Row[]> {
    return {
      integration_commissions: [],
      integration_merchants: [],
      orders: [{ id: "order-1", user_id: "user-1", modrator_order_id: "mod-order-1" }],
      ...extra,
    };
  }

  it("rejects dafter_order_id owned by another user with 422", async () => {
    setupDb(commissionDb());
    const r = await handleCommissionEvent({
      auth: AUTH,
      body: { external_fee_id: "fee-1", amount: 50, dafter_order_id: "order-foreign" },
      eventType: "commission.accrued",
    });
    expect(r.status).toBe(422);
    expect(r.payload["error"]).toBe("order_mapping_not_found");
    expect(upserts.length).toBe(0);
  });

  it("writes the commission with the verified order id", async () => {
    setupDb(commissionDb());
    const r = await handleCommissionEvent({
      auth: AUTH,
      body: { external_fee_id: "fee-1", amount: 50, dafter_order_id: "order-1" },
      eventType: "commission.accrued",
    });
    expect(r.status).toBe(200);
    expect(upserts[0]?.row["order_id"]).toBe("order-1");
  });

  it("rejects reversed -> accrued with 409 invalid_commission_transition", async () => {
    setupDb(
      commissionDb({
        integration_commissions: [
          {
            id: "com-1",
            user_id: "user-1",
            app_slug: "kassebni",
            installation_id: "inst-1",
            external_fee_id: "fee-1",
            status: "reversed",
          },
        ],
      }),
    );
    const r = await handleCommissionEvent({
      auth: AUTH,
      body: { external_fee_id: "fee-1", amount: 50 },
      eventType: "commission.accrued",
    });
    expect(r.status).toBe(409);
    expect(r.payload["error"]).toBe("invalid_commission_transition");
  });
});

describe("handleTraderBalanceUpdated (real handler)", () => {
  it("rejects a stale as_of with 409 stale_event", async () => {
    setupDb({
      integration_merchants: [
        {
          id: "merchant-1",
          user_id: "user-1",
          app_slug: "kassebni",
          installation_id: "inst-1",
          environment: "live",
          trader_external_id: "trader-9",
        },
      ],
      integration_merchant_balances: [
        {
          user_id: "user-1",
          app_slug: "kassebni",
          installation_id: "inst-1",
          environment: "live",
          merchant_id: "merchant-1",
          as_of: "2026-12-27T10:00:00.000Z",
        },
      ],
    });
    const r = await handleTraderBalanceUpdated({
      auth: AUTH,
      body: { trader_external_id: "trader-9", as_of: "2026-12-27T09:00:00.000Z", available: 10 },
    });
    expect(r.status).toBe(409);
    expect(r.payload["error"]).toBe("stale_event");
  });

  it("accepts a fresh as_of and upserts the mirror row", async () => {
    setupDb({
      integration_merchants: [
        {
          id: "merchant-1",
          user_id: "user-1",
          app_slug: "kassebni",
          installation_id: "inst-1",
          environment: "live",
          trader_external_id: "trader-9",
        },
      ],
      integration_merchant_balances: [],
    });
    const r = await handleTraderBalanceUpdated({
      auth: AUTH,
      body: { trader_external_id: "trader-9", as_of: "2026-12-27T11:00:00.000Z", available: 10 },
    });
    expect(r.status).toBe(200);
    expect(upserts.some((u) => u.table === "integration_merchant_balances")).toBe(true);
  });
});

describe("handleOrderTraderAssigned (real handler)", () => {
  it("rejects a foreign user_id in the payload with 403", async () => {
    setupDb({});
    const r = await handleOrderTraderAssigned({
      auth: AUTH,
      body: { trader_external_id: "t1", dafter_order_id: "order-1", user_id: "user-OTHER" },
    });
    expect(r.status).toBe(403);
    expect(r.payload["error"]).toBe("user_mismatch");
  });

  it("rejects a foreign environment in the payload with 422", async () => {
    setupDb({});
    const r = await handleOrderTraderAssigned({
      auth: AUTH,
      body: { trader_external_id: "t1", dafter_order_id: "order-1", environment: "trial" },
    });
    expect(r.status).toBe(422);
    expect(r.payload["error"]).toBe("environment_mismatch");
  });
});

describe("handleTraderUpserted (real handler)", () => {
  it("upserts the merchant row", async () => {
    setupDb({ integration_merchants: [] });
    const r = await handleTraderUpserted({
      auth: AUTH,
      body: { trader_external_id: "trader-9", name: "Trader Nine" },
    });
    expect(r.status).toBe(200);
    expect(upserts[0]?.row["trader_external_id"]).toBe("trader-9");
  });
});

describe("listV1Orders (real handler, DB canonical RPC)", () => {
  const ordersDb = {
    orders: [
      { id: "o1", user_id: "user-1", order_no: 101, order_reference: "MOD-1042", modrator_order_id: "m1", status: "delivered", return_state: "pending_full", shipping_cost: 30, shipping_cost_confirmed: true, updated_at: "2026-12-27T03:00:00Z" },
      { id: "o2", user_id: "user-1", modrator_order_id: "m2", status: "returned_full", return_state: null, shipping_cost: 30, shipping_cost_confirmed: true, updated_at: "2026-12-27T02:00:00Z" },
      { id: "o3", user_id: "user-1", modrator_order_id: "m3", status: "delivered", return_state: null, shipping_cost: 30, shipping_cost_confirmed: true, updated_at: "2026-12-27T01:00:00Z" },
    ],
    order_items: [],
    order_operating_costs: [],
  };

  it("resolves canonical_status through get_order_canonical_status including return_state overrides", async () => {
    setupDb(ordersDb);
    const r = await listV1Orders({ userId: "user-1", limit: 50, offset: 0 });
    expect(mocks.rpc.mock.calls.some((c: any[]) => c[0] === "get_order_canonical_status")).toBe(true);
    expect(r.orders.map((o) => o.canonical_status)).toEqual(["returned", "returned", "delivered"]);
    expect(r.orders[0]).toMatchObject({ order_no: 101, order_reference: "MOD-1042" });
    expect(r.total).toBe(3);
  });

  it("filters by canonical status with exact total before pagination", async () => {
    setupDb(ordersDb);
    const page1 = await listV1Orders({ userId: "user-1", status: "returned", limit: 1, offset: 0 });
    expect(page1.total).toBe(2);
    expect(page1.orders).toHaveLength(1);
    expect(page1.orders[0]?.dafter_order_id).toBe("o1");
    const page2 = await listV1Orders({ userId: "user-1", status: "returned", limit: 1, offset: 1 });
    expect(page2.total).toBe(2);
    expect(page2.orders[0]?.dafter_order_id).toBe("o2");
  });

  it("exposes total_operating_cost equal to actual_total without altering other operating_cost fields", async () => {
    setupDb({
      ...ordersDb,
      order_operating_costs: [
        {
          order_id: "o1",
          user_id: "user-1",
          expected_total: 100,
          actual_total: 120,
          is_confirmed: true,
          currency: "EGP",
          breakdown: { shipping: 50, packaging: 20, other: 50 },
          version: 3,
        },
      ],
    });
    const r = await listV1Orders({ userId: "user-1", limit: 50, offset: 0 });
    const cost = r.orders.find((o) => o.dafter_order_id === "o1")?.operating_cost;
    expect(cost).not.toBeNull();
    expect(cost?.total_operating_cost).toBe(cost?.actual_total);
    expect(cost).toMatchObject({
      expected_total: 100,
      actual_total: 120,
      is_confirmed: true,
      currency: "EGP",
      breakdown: { shipping: 50, packaging: 20, other: 50 },
      version: 3,
    });
  });
});

describe("listV1Inventory (real handler)", () => {
  it("filters by trader at DB level before pagination", async () => {
    setupDb({
      integration_merchants: [
        { id: "merchant-1", user_id: "user-1", app_slug: "kassebni", installation_id: "inst-1", environment: "live", trader_external_id: "trader-9" },
      ],
      products: [],
      merchant_inventory_balances: [
        { user_id: "user-1", app_slug: "kassebni", installation_id: "inst-1", environment: "live", merchant_id: "merchant-1", product_id: "prod-1", variant_id: null, location_code: "warehouse", remaining_qty: 5 },
        { user_id: "user-1", app_slug: "kassebni", installation_id: "inst-1", environment: "live", merchant_id: "merchant-OTHER", product_id: "prod-1", variant_id: null, location_code: "warehouse", remaining_qty: 9 },
      ],
    });
    const r = await listV1Inventory({
      userId: "user-1",
      appSlug: "kassebni",
      installationId: "inst-1",
      environment: "live",
      traderExternalId: "trader-9",
      limit: 1,
      offset: 0,
    });
    expect(r.balances).toHaveLength(1);
    expect(r.balances[0]?.merchant_id).toBe("merchant-1");
    expect(r.balances[0]?.remaining_qty).toBe(5);
  });

  it("returns empty for an unknown trader_external_id", async () => {
    setupDb({ integration_merchants: [], products: [], merchant_inventory_balances: [] });
    const r = await listV1Inventory({
      userId: "user-1",
      appSlug: "kassebni",
      installationId: "inst-1",
      environment: "live",
      traderExternalId: "nobody",
      limit: 50,
      offset: 0,
    });
    expect(r.balances).toEqual([]);
  });
});
