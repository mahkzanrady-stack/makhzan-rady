/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from },
}));
vi.mock("@/lib/oauth/crypto.server", () => ({
  sha256Hex: vi.fn(async (v: string) => `hash:${v}`),
}));

import { authenticateIntegrationRequest } from "./integration-auth.server";

const USER = "user-1";
const CLIENT = "client-1";
const INSTALLATION = "inst-1";
const APP_ID = "app-1";

function chainFor(row: unknown) {
  const chain: any = {};
  for (const m of ["select", "eq", "in", "is", "gt", "order", "limit", "range"])
    chain[m] = vi.fn(() => chain);
  chain.maybeSingle = vi.fn(async () => ({ data: row, error: null }));
  chain.single = vi.fn(async () => ({ data: row, error: null }));
  chain.then = (resolve: any, reject: any) =>
    Promise.resolve({ data: row ? [row] : [], error: null }).then(resolve, reject);
  return chain;
}

function validToken(overrides: Record<string, unknown> = {}) {
  return {
    id: "tok-1",
    client_id: CLIENT,
    user_id: USER,
    scopes: ["orders:read", "inventory:write"],
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    revoked_at: null,
    installation_id: INSTALLATION,
    ...overrides,
  };
}

function setupDb(
  opts: {
    token?: unknown;
    client?: unknown;
    installation?: unknown;
    app?: unknown;
  } = {},
) {
  const token = opts.token === undefined ? validToken() : opts.token;
  const client = opts.client === undefined ? { id: CLIENT, is_active: true } : opts.client;
  const installation =
    opts.installation === undefined
      ? {
          installation_id: INSTALLATION,
          user_id: USER,
          client_id: CLIENT,
          environment: "live",
          status: "active",
          app_id: APP_ID,
        }
      : opts.installation;
  const app = opts.app === undefined ? { slug: "kassebni", is_active: true } : opts.app;
  const rows: Record<string, unknown> = {
    oauth_server_tokens: token,
    oauth_server_clients: client,
    integration_installations: installation,
    integration_apps: app,
  };
  mocks.from.mockImplementation((table: string) => chainFor(rows[table] ?? null));
}

function req(headers: Record<string, string> = {}): Request {
  return new Request("https://dafter.test/api/public/integrations/v1/orders", {
    headers: { authorization: "Bearer secret-token", ...headers },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setupDb();
});

describe("authenticateIntegrationRequest (real implementation)", () => {
  it("returns the full context for a valid token with the required scope", async () => {
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toMatchObject({
      error: null,
      userId: USER,
      clientId: CLIENT,
      appSlug: "kassebni",
      installationId: INSTALLATION,
      environment: "live",
    });
    if (!r.error) expect(r.scopes).toContain("orders:read");
  });

  it("accepts any-of scope arrays", async () => {
    const r = await authenticateIntegrationRequest(req(), [
      "commissions:write",
      "inventory:write",
    ]);
    expect(r.error).toBeNull();
  });

  it("rejects a trial environment header on a live installation with 422 environment_mismatch", async () => {
    const r = await authenticateIntegrationRequest(
      req({ "x-integration-environment": "trial" }),
      "orders:read",
    );
    expect(r).toEqual({ error: "environment_mismatch", status: 422 });
  });

  it("allows a matching environment header", async () => {
    const r = await authenticateIntegrationRequest(
      req({ "x-integration-environment": "live" }),
      "orders:read",
    );
    expect(r.error).toBeNull();
  });

  it("rejects a foreign installation_id header with 403 installation_mismatch", async () => {
    const r = await authenticateIntegrationRequest(
      req({ "x-dafter-installation-id": "other-installation" }),
      "orders:read",
    );
    expect(r).toEqual({ error: "installation_mismatch", status: 403 });
  });

  it("rejects requests without a bearer token with 401", async () => {
    const bare = new Request("https://dafter.test/x");
    const r = await authenticateIntegrationRequest(bare, "orders:read");
    expect(r).toEqual({ error: "invalid_bearer_token", status: 401 });
  });

  it("rejects unknown tokens with 401", async () => {
    setupDb({ token: null });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "invalid_bearer_token", status: 401 });
  });

  it("rejects revoked tokens with 401", async () => {
    setupDb({ token: validToken({ revoked_at: new Date().toISOString() }) });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "invalid_bearer_token", status: 401 });
  });

  it("rejects expired tokens with 401", async () => {
    setupDb({ token: validToken({ expires_at: new Date(Date.now() - 1000).toISOString() }) });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "invalid_bearer_token", status: 401 });
  });

  it("rejects tokens whose client is inactive with 401", async () => {
    setupDb({ client: { id: CLIENT, is_active: false } });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "invalid_bearer_token", status: 401 });
  });

  it("rejects tokens without an installation with 403 installation_mismatch", async () => {
    setupDb({ token: validToken({ installation_id: null }) });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "installation_mismatch", status: 403 });
  });

  it("rejects when no active installation matches token+user+client", async () => {
    setupDb({ installation: null });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "installation_mismatch", status: 403 });
  });

  it("rejects a revoked installation with 403", async () => {
    setupDb({
      installation: {
        installation_id: INSTALLATION,
        user_id: USER,
        client_id: CLIENT,
        environment: "live",
        status: "revoked",
        app_id: APP_ID,
      },
    });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "installation_mismatch", status: 403 });
  });

  it("rejects when the linked app is inactive with 403", async () => {
    setupDb({ app: { slug: "kassebni", is_active: false } });
    const r = await authenticateIntegrationRequest(req(), "orders:read");
    expect(r).toEqual({ error: "installation_mismatch", status: 403 });
  });

  it("rejects missing required scope with 403 insufficient_scope", async () => {
    setupDb({ token: validToken({ scopes: ["user:profile"] }) });
    const r = await authenticateIntegrationRequest(req(), "commissions:write");
    expect(r).toEqual({ error: "insufficient_scope", status: 403 });
  });
});
