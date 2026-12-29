/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("@/lib/oauth/vault.server", () => ({
  optionalOAuthVaultSecret: vi.fn(async () => undefined),
}));
vi.mock("@/lib/integrations/modrator-dispatcher.server", () => ({
  dispatchModratorOutboxBounded: vi.fn(async () => undefined),
}));

import {
  SUPPORTED_SCOPES_LIST,
  validateScopesForAppAndClient,
  getAuthorizationDetails,
  createAuthorizationCode,
} from "./provider.server";

const KASSEBNI_SCOPES = [
  "user:profile",
  "delivery_catalog:read",
  "orders:read",
  "orders:write",
  "inventory:read",
  "inventory:write",
  "merchants:write",
  "balances:write",
  "commissions:write",
];
const ALL_SUPPORTED_SCOPES = [
  ...KASSEBNI_SCOPES.slice(0, 4),
  "products:write",
  ...KASSEBNI_SCOPES.slice(4),
];

describe("provider: SUPPORTED_SCOPES is exactly the 10 supported scopes", () => {
  it("contains exactly the required scopes in order", () => {
    expect([...SUPPORTED_SCOPES_LIST]).toEqual(ALL_SUPPORTED_SCOPES);
  });
});

describe("provider: kassebni client registration without name === 'Modrator'", () => {
  const kassebniApp = {
    id: "app-kassebni",
    slug: "kassebni",
    is_active: true,
    allowed_scopes: KASSEBNI_SCOPES,
  };

  it("allows every kassebni scope when app and client both allow it", () => {
    const client = { allowed_scopes: KASSEBNI_SCOPES };
    for (const scope of KASSEBNI_SCOPES) {
      expect(validateScopesForAppAndClient([scope], kassebniApp, client).ok).toBe(true);
    }
  });

  it("supports products:write globally without granting it to Kassebni", () => {
    expect(ALL_SUPPORTED_SCOPES).toContain("products:write");
    expect(KASSEBNI_SCOPES).not.toContain("products:write");
  });

  it("rejects a scope outside app.allowed_scopes", () => {
    const modratorApp = {
      id: "app-modrator",
      slug: "modrator",
      is_active: true,
      allowed_scopes: ["user:profile", "delivery_catalog:read", "orders:write"],
    };
    const client = { allowed_scopes: KASSEBNI_SCOPES };
    const r = validateScopesForAppAndClient(["commissions:write"], modratorApp, client);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.invalid_scope).toBe("commissions:write");
  });

  it("rejects a scope outside client.allowed_scopes", () => {
    const client = { allowed_scopes: ["user:profile"] };
    const r = validateScopesForAppAndClient(["orders:read"], kassebniApp, client);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.invalid_scope).toBe("orders:read");
  });

  it("rejects unknown scopes entirely", () => {
    const client = { allowed_scopes: [...KASSEBNI_SCOPES, "admin:all"] };
    const app = { ...kassebniApp, allowed_scopes: [...KASSEBNI_SCOPES, "admin:all"] };
    const r = validateScopesForAppAndClient(["admin:all"], app, client);
    expect(r.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Real getAuthorizationDetails / createAuthorizationCode behavior with a
// mocked supabaseAdmin chain. Covers the two fixed OAuth defects:
//  1) `trial` installations must be registrable (environment threaded
//     through instead of hardcoded "live").
//  2) A client requesting only `user:profile` must not require an
//     `integration_apps` row at all.
// ---------------------------------------------------------------------------

const REDIRECT = "https://app.example.test/callback";
const CHALLENGE = "a".repeat(43);
const USER_ID = "user-1";
const CLIENT_ROW_ID = "client-row-1";

function chainFor(table: string, db: Record<string, Record<string, unknown>[]>) {
  const rows = db[table] ?? [];
  const filters: Array<{ col: string; val: unknown }> = [];
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn((col: string, val: unknown) => {
      filters.push({ col, val });
      return chain;
    }),
    is: vi.fn(() => chain),
    gt: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    insert: vi.fn(() => chain),
    update: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => {
      const found = rows.find((r) => filters.every((f) => r[f.col] === f.val)) ?? null;
      return { data: found, error: null };
    }),
    single: vi.fn(async () => {
      const found = rows.find((r) => filters.every((f) => r[f.col] === f.val)) ?? null;
      return { data: found, error: found ? null : { message: "no rows" } };
    }),
    then: (resolve: any, reject: any) =>
      Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  };
  return chain;
}

function setupDb(db: Record<string, Record<string, unknown>[]>) {
  mocks.from.mockImplementation((table: string) => chainFor(table, db));
  mocks.rpc.mockImplementation(async () => ({ data: true, error: null }));
}

function clientRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CLIENT_ROW_ID,
    client_id: "pub-client-1",
    client_secret_hash: "hash",
    name: "Kassebni",
    redirect_uris: [REDIRECT],
    allowed_scopes: KASSEBNI_SCOPES,
    is_active: true,
    ...overrides,
  };
}

function baseAuthInput(overrides: Record<string, unknown> = {}) {
  return {
    clientId: "pub-client-1",
    redirectUri: REDIRECT,
    responseType: "code",
    scope: "user:profile orders:read",
    codeChallenge: CHALLENGE,
    codeChallengeMethod: "S256",
    ...overrides,
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  setupDb({
    oauth_server_clients: [clientRow()],
    integration_apps: [
      { id: "app-kassebni", slug: "kassebni", is_active: true, allowed_scopes: KASSEBNI_SCOPES },
    ],
    integration_installations: [],
    dafter_modrator_installations: [],
    oauth_authorization_codes: [],
  });
});

describe("getAuthorizationDetails: environment handling (real provider)", () => {
  it("defaults to live when no environment is requested", async () => {
    const details = await getAuthorizationDetails(baseAuthInput());
    expect(details.environment).toBe("live");
    expect(details.profileOnly).toBe(false);
  });

  it("accepts environment=trial and reports profileOnly=false for integration scopes", async () => {
    const details = await getAuthorizationDetails(baseAuthInput({ environment: "trial" }));
    expect(details.environment).toBe("trial");
    expect(details.profileOnly).toBe(false);
  });

  it("rejects unknown environments", async () => {
    await expect(
      getAuthorizationDetails(baseAuthInput({ environment: "staging" })),
    ).rejects.toThrow("oauth_request_invalid");
  });
});

describe("getAuthorizationDetails: profile-only clients need no integration app", () => {
  it("allows user:profile-only requests for a client with no integration_apps row", async () => {
    setupDb({
      oauth_server_clients: [
        clientRow({ name: "Standalone App", allowed_scopes: ["user:profile"] }),
      ],
      integration_apps: [],
      integration_installations: [],
    });
    const details = await getAuthorizationDetails(baseAuthInput({ scope: "user:profile" }));
    expect(details.profileOnly).toBe(true);
    expect(details.scopes).toEqual(["user:profile"]);
    expect(details.installationId).toBeNull();
  });

  it("still rejects integration scopes when no integration app exists", async () => {
    setupDb({
      oauth_server_clients: [
        clientRow({ name: "Standalone App", allowed_scopes: KASSEBNI_SCOPES }),
      ],
      integration_apps: [],
      integration_installations: [],
    });
    await expect(getAuthorizationDetails(baseAuthInput())).rejects.toThrow(
      "oauth_installation_client_invalid",
    );
  });
});

describe("createAuthorizationCode: trial installation registration (real provider)", () => {
  it("registers the installation with p_environment=trial", async () => {
    const url = await createAuthorizationCode({
      userId: USER_ID,
      ...baseAuthInput({ environment: "trial" }),
    });
    expect(url).toContain(REDIRECT);
    const registerCall = mocks.rpc.mock.calls.find(
      (c: any[]) => c[0] === "register_integration_installation",
    );
    expect(registerCall).toBeTruthy();
    expect(registerCall?.[1]).toMatchObject({ p_environment: "trial" });
  });

  it("registers the installation with p_environment=live by default", async () => {
    await createAuthorizationCode({ userId: USER_ID, ...baseAuthInput() });
    const registerCall = mocks.rpc.mock.calls.find(
      (c: any[]) => c[0] === "register_integration_installation",
    );
    expect(registerCall?.[1]).toMatchObject({ p_environment: "live" });
  });

  it("profile-only authorization registers no installation", async () => {
    setupDb({
      oauth_server_clients: [
        clientRow({ name: "Standalone App", allowed_scopes: ["user:profile"] }),
      ],
      integration_apps: [],
      integration_installations: [],
      oauth_authorization_codes: [],
    });
    const url = await createAuthorizationCode({
      userId: USER_ID,
      ...baseAuthInput({ scope: "user:profile" }),
    });
    expect(url).toContain(REDIRECT);
    const registerCall = mocks.rpc.mock.calls.find(
      (c: any[]) => c[0] === "register_integration_installation",
    );
    expect(registerCall).toBeUndefined();
  });
});
