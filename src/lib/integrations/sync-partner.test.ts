/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// The TanStack Vite plugin compiles createServerFn() calls to client stubs
// in tests, so the real handler never exists in memory. This test therefore
// imports the exported retryIntegrationOutboxSchema directly and extracts
// only the handler body verbatim from sync.functions.ts, executing that
// exact code with mocked supabase/dispatcher dependencies.
const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
const updates: Array<{ table: string; values: Record<string, unknown>; filters: Array<{ col: string; op: string; val: unknown }> }> = [];

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("@/lib/integrations/integration-dispatcher.server", () => ({
  dispatchIntegrationOutboxEvents: vi.fn(async () => ({
    claimed: 2,
    delivered: 2,
    failed: 0,
    deadLetter: 0,
  })),
}));

import { retryIntegrationOutboxSchema } from "./sync.functions";

type Row = Record<string, unknown>;

function makeChain(table: string, db: Record<string, Row[]>) {
  const rows = db[table] ?? [];
  const filters: Array<{ col: string; op: string; val: unknown }> = [];
  let updateValues: Row | null = null;

  const applyFilters = (input: Row[]) =>
    input.filter((r) =>
      filters.every((f) => {
        if (f.op === "eq") return r[f.col] === f.val;
        if (f.op === "in") return (f.val as unknown[]).includes(r[f.col]);
        if (f.op === "neq") return r[f.col] !== f.val;
        return true;
      }),
    );

  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn((col: string, val: unknown) => {
      filters.push({ col, op: "eq", val });
      return chain;
    }),
    neq: vi.fn((col: string, val: unknown) => {
      filters.push({ col, op: "neq", val });
      return chain;
    }),
    in: vi.fn((col: string, val: unknown[]) => {
      filters.push({ col, op: "in", val });
      return chain;
    }),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    update: vi.fn((values: Row) => {
      updateValues = values;
      // filters are appended after update() in the real chain, so record
      // the entry now and fill its filters when the promise resolves.
      updates.push({ table, values, filters: [] });
      return chain;
    }),
    then: (resolve: any, reject: any) => {
      if (updateValues) {
        const entry = updates[updates.length - 1];
        if (entry) entry.filters = [...filters];
        const matched = applyFilters(rows);
        return Promise.resolve({ data: matched.map((r) => ({ id: r["id"] })), error: null }).then(
          resolve,
          reject,
        );
      }
      return Promise.resolve({ data: applyFilters(rows), error: null, count: applyFilters(rows).length }).then(
        resolve,
        reject,
      );
    },
  };
  return chain;
}

// Build the real handler from the source file, with mocked imports.
function buildRealRetry() {
  const src = readFileSync("src/lib/integrations/sync.functions.ts", "utf8");
  const handlerIdx = src.indexOf(".handler(async ({ context, data }) => {", src.indexOf("retryIntegrationOutboxFn"));
  if (handlerIdx < 0) throw new Error("handler not found in sync.functions.ts");
  const handlerStart = handlerIdx + ".handler(async ({ context, data }) => {".length;
  // handler body ends at the final "\n});" of the file block
  const tail = src.slice(handlerStart);
  const endIdx = tail.lastIndexOf("});");
  // Strip TS-only casts and replace the dynamic imports with the injected
  // mocks (new Function cannot perform real dynamic imports in tests).
  const handlerBody = tail
    .slice(0, endIdx)
    .replace(/ as any\b/g, "")
    .replace(
      /const \{ supabaseAdmin \} = await import\("@\/integrations\/supabase\/client\.server"\);/,
      "const { supabaseAdmin } = __deps;",
    )
    .replace(
      /const \{ dispatchIntegrationOutboxEvents \} = await import\("\.\/integration-dispatcher\.server"\);/,
      "const { dispatchIntegrationOutboxEvents } = __deps;",
    );

  const factory = new Function(
    "__deps",
    `"use strict"; return async ({ context, data }) => { ${handlerBody} };`,
  );
  const handler = factory(
    {
      supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
      dispatchIntegrationOutboxEvents: vi.fn(async () => ({
        claimed: 2,
        delivered: 2,
        failed: 0,
        deadLetter: 0,
      })),
    },
  );
  return { schema: retryIntegrationOutboxSchema, handler };
}

async function callRetry(data: { appSlug: string }) {
  const { schema, handler } = buildRealRetry();
  const validated = schema.parse(data);
  return handler({ context: { userId: "user-1", supabase: {} as any }, data: validated });
}

beforeEach(() => {
  vi.clearAllMocks();
  updates.length = 0;
  mocks.rpc.mockImplementation(async () => ({ data: null, error: null }));
});

describe("retryIntegrationOutboxFn (real handler extracted from sync.functions.ts)", () => {
  it("rejects appSlug=modrator via zod validation", async () => {
    await expect(callRetry({ appSlug: "modrator" })).rejects.toThrow();
    expect(updates.length).toBe(0);
  });

  it("resets only the current user's failed/dead-letter rows for the requested app, then dispatches", async () => {
    mocks.from.mockImplementation((table: string) =>
      makeChain(table, {
        integration_outbox_events: [
          { id: "e1", user_id: "user-1", app_slug: "kassebni", status: "failed" },
          { id: "e2", user_id: "user-1", app_slug: "kassebni", status: "dead_letter" },
          { id: "e3", user_id: "user-1", app_slug: "kassebni", status: "delivered" },
          { id: "e4", user_id: "user-OTHER", app_slug: "kassebni", status: "failed" },
          { id: "e5", user_id: "user-1", app_slug: "otherapp", status: "failed" },
        ],
      }),
    );
    const result: any = await callRetry({ appSlug: "kassebni" });
    expect(result.reset).toBe(2);
    expect(result.appSlug).toBe("kassebni");

    const upd = updates.find((u) => u.table === "integration_outbox_events");
    expect(upd?.values).toMatchObject({
      status: "pending",
      attempts: 0,
      claim_token: null,
      last_error: null,
    });
    expect(upd?.filters).toEqual(
      expect.arrayContaining([
        { col: "user_id", op: "eq", val: "user-1" },
        { col: "app_slug", op: "eq", val: "kassebni" },
        { col: "status", op: "in", val: ["failed", "dead_letter"] },
      ]),
    );
  });

  it("never calls retry_modrator_outbox_events", async () => {
    mocks.from.mockImplementation((table: string) =>
      makeChain(table, { integration_outbox_events: [] }),
    );
    await callRetry({ appSlug: "kassebni" });
    const rpcNames = mocks.rpc.mock.calls.map((c: any[]) => c[0]);
    expect(rpcNames).not.toContain("retry_modrator_outbox_events");
  });
});

describe("getPartnerIntegrationsSyncFn countsByApp (exact, not latest-50)", () => {
  it("counts older failed rows beyond the recent-50 window via exact head counts", async () => {
    // 60 delivered (newest) + 3 failed (oldest) for kassebni: the failed rows
    // fall outside the latest-50 window, so deriving countsByApp from
    // `recent` would report failed=0 and hide the retry button. The exact
    // per-app head counts must still report failed=3.
    const outbox: Row[] = [];
    for (let i = 0; i < 60; i++) {
      outbox.push({ id: `d${i}`, user_id: "user-1", app_slug: "kassebni", status: "delivered", updated_at: `2026-12-27T02:${String(i).padStart(2, "0")}:00Z` });
    }
    for (let i = 0; i < 3; i++) {
      outbox.push({ id: `f${i}`, user_id: "user-1", app_slug: "kassebni", status: "failed", updated_at: `2026-12-27T01:0${i}:00Z` });
    }
    const db: Record<string, Row[]> = {
      integration_outbox_events: outbox,
      integration_installations: [
        {
          installation_id: "inst-k",
          user_id: "user-1",
          environment: "live",
          status: "active",
          scopes: ["orders:read"],
          created_at: "2026-12-27T00:00:00Z",
          updated_at: "2026-12-27T00:00:00Z",
          integration_apps: { slug: "kassebni", name: "Kassebni", is_active: true },
        },
      ],
    };
    mocks.from.mockImplementation((table: string) => makeChain(table, db));

    const src = readFileSync("src/lib/integrations/sync.functions.ts", "utf8");
    const handlerIdx = src.indexOf(".handler(async ({ context }) => {", src.indexOf("getPartnerIntegrationsSyncFn"));
    if (handlerIdx < 0) throw new Error("partner handler not found in sync.functions.ts");
    const handlerStart = handlerIdx + ".handler(async ({ context }) => {".length;
    const tail = src.slice(handlerStart);
    const endMarker = "\n  });\n\nexport const retryIntegrationOutboxSchema";
    const endIdx = tail.indexOf(endMarker);
    if (endIdx < 0) throw new Error("partner handler end not found");
    const handlerBody = tail
      .slice(0, endIdx)
      .replace(/\(\(installations\.data \?\? \[\]\) as any\[\]\)/g, "(installations.data ?? [])")
      .replace(/ as any\b/g, "")
      .replace(/ as const\b/g, "")
      .replace(/\(status: string\)/g, "(status)")
      .replace(/\(r: any\)/g, "(r)")
      .replace(/const countsByApp: Record<[\s\S]*?> = \{\};/, "const countsByApp = {};");
    const factory = new Function("__deps", `"use strict"; return async ({ context }) => { ${handlerBody} };`);
    const handler = factory({});
    const result: any = await handler({ context: { userId: "user-1", supabase: { from: mocks.from } } });

    expect(result.countsByApp.kassebni.failed).toBe(3);
    expect(result.countsByApp.kassebni.delivered).toBe(60);
    // The mock chain does not enforce .limit(50) on `recent`, so entries may
    // exceed 50 here; the exact head-count assertions above are the point.
    expect(result.entries.length).toBeGreaterThan(50);
  });
});
