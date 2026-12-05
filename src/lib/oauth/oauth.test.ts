import assert from "node:assert/strict";
import test from "node:test";
import {
  computePkceS256Challenge,
  decryptOAuthSecret,
  encryptOAuthSecret,
  generatePkcePair,
  parseBasicAuthHeader,
  sha256Hex,
  verifyPkceS256,
} from "./crypto";
import {
  findApprovedAppByServerClientId,
  getApprovedAppConfig,
  isRedirectUriAllowed,
  validateRequestedScopes,
  resolveOAuthEncryptionKey,
  getOAuthEncryptionKeyStatus,
} from "./registry.server";
import {
  exchangeAuthorizationCode,
  introspectServerToken,
  issueAuthorizationCode,
  refreshServerToken,
  revokeServerToken,
  validateAuthorizationRequest,
  verifyOAuthAccessToken,
} from "./server.server";
import {
  completeOutboundOAuth,
  disconnectAppIntegration,
  getValidOutboundAccessToken,
  listWorkspaceIntegrations,
  startOutboundOAuth,
  applyTokenEndpointAuth,
} from "./client.server";
import { getOAuthServerMetadata, resolveOAuthIssuer } from "./metadata.server";
import { createManagedOAuthClient } from "./admin.server";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

function createInMemoryOAuthDb() {
  const tables: Record<string, Row[]> = {
    api_workspaces: [],
    oauth_connections: [],
    oauth_connection_secrets: [],
    oauth_client_states: [],
    oauth_client_providers: [],
    oauth_authorization_codes: [],
    oauth_server_tokens: [],
    oauth_server_clients: [],
    oauth_audit_events: [],
  };

  const makeBuilder = (tableName: string) => {
    const rows = tables[tableName]!;
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: Row | null = null;
    let upsertConflict: string | null = null;
    const filters: Array<(row: Row) => boolean> = [];

    const applyFilters = (list: Row[]) => list.filter((r) => filters.every((fn) => fn(r)));

    const execute = () => {
      if (op === "insert" && payload) {
        const next = {
          id: payload["id"] ?? crypto.randomUUID(),
          token_family_id: payload["token_family_id"] ?? crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...payload,
        };
        rows.push(next);
        return { data: [next], error: null };
      }
      if (op === "upsert" && payload) {
        const keys = (upsertConflict ?? "id").split(",").map((k) => k.trim());
        const existing = rows.find((r) => keys.every((k) => r[k] === payload![k]));
        if (existing) {
          Object.assign(existing, payload);
          return { data: [existing], error: null };
        }
        const next = {
          id: payload["id"] ?? crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...payload,
        };
        rows.push(next);
        return { data: [next], error: null };
      }
      if (op === "update" && payload) {
        const matched = applyFilters(rows);
        for (const r of matched) Object.assign(r, payload);
        return { data: matched, error: null };
      }
      if (op === "delete") {
        const matched = applyFilters(rows);
        for (const m of matched) {
          const idx = rows.indexOf(m);
          if (idx >= 0) rows.splice(idx, 1);
        }
        return { data: matched, error: null };
      }
      return { data: applyFilters(rows), error: null };
    };

    const builder: any = {
      select() {
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      insert(data: Row) {
        op = "insert";
        payload = data;
        return builder;
      },
      upsert(data: Row, opts?: { onConflict?: string }) {
        op = "upsert";
        payload = data;
        upsertConflict = opts?.onConflict ?? null;
        return builder;
      },
      update(data: Row) {
        op = "update";
        payload = data;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      or(expr: string) {
        const parts = expr.split(",").map((part) => {
          const [col, cmp, ...rest] = part.split(".");
          return { col: col!, cmp: cmp!, val: rest.join(".") };
        });
        filters.push((r) => parts.some((p) => p.cmp === "eq" && r[p.col] === p.val));
        return builder;
      },
      maybeSingle() {
        const res = execute();
        return Promise.resolve({ data: res.data[0] ?? null, error: res.error });
      },
      single() {
        const res = execute();
        return Promise.resolve({
          data: res.data[0] ?? null,
          error: res.data[0] ? null : { message: "not_found" },
        });
      },
      then(resolve: any, reject: any) {
        return Promise.resolve(execute()).then(resolve, reject);
      },
    };
    return builder;
  };

  return {
    tables,
    from(name: string) {
      return makeBuilder(name);
    },
  };
}

const TEST_ENC_KEY = "test-oauth-encryption-key-with-at-least-64-characters-0123456789abcdef";

test("OAuth encryption key prefers a valid environment key without querying Vault", async () => {
  const saved = process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  process.env["OAUTH_TOKEN_ENCRYPTION_KEY"] = TEST_ENC_KEY;
  let rpcCalled = false;
  try {
    const db = {
      rpc: async () => {
        rpcCalled = true;
        return { data: null, error: null };
      },
    };
    assert.equal(await resolveOAuthEncryptionKey(db), TEST_ENC_KEY);
    assert.equal(rpcCalled, false);
    assert.deepEqual(await getOAuthEncryptionKeyStatus(db), { ready: true, source: "environment" });
  } finally {
    if (saved === undefined) delete process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
    else process.env["OAUTH_TOKEN_ENCRYPTION_KEY"] = saved;
  }
});

test("OAuth encryption key falls back to Vault only when the environment key is absent", async () => {
  const saved = process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  delete process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  try {
    const db = {
      rpc: async (name: string) =>
        name === "get_oauth_encryption_key"
          ? { data: TEST_ENC_KEY, error: null }
          : { data: true, error: null },
    };
    assert.equal(await resolveOAuthEncryptionKey(db), TEST_ENC_KEY);
    assert.deepEqual(await getOAuthEncryptionKeyStatus(db), { ready: true, source: "vault" });
  } finally {
    if (saved === undefined) delete process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
    else process.env["OAUTH_TOKEN_ENCRYPTION_KEY"] = saved;
  }
});

test("OAuth key resolution fails closed without either source and never masks an invalid configured key", async () => {
  const saved = process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  delete process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  try {
    const missingDb = { rpc: async () => ({ data: null, error: null }) };
    await assert.rejects(
      () => resolveOAuthEncryptionKey(missingDb),
      /oauth_encryption_key_unavailable/,
    );
    assert.deepEqual(await getOAuthEncryptionKeyStatus(missingDb), {
      ready: false,
      source: "missing",
    });

    process.env["OAUTH_TOKEN_ENCRYPTION_KEY"] = "short-invalid-key";
    const vaultDb = { rpc: async () => ({ data: TEST_ENC_KEY, error: null }) };
    await assert.rejects(() => resolveOAuthEncryptionKey(vaultDb), /invalid_oauth_encryption_key/);
    assert.deepEqual(await getOAuthEncryptionKeyStatus(vaultDb), {
      ready: false,
      source: "invalid-environment",
    });
  } finally {
    if (saved === undefined) delete process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
    else process.env["OAUTH_TOKEN_ENCRYPTION_KEY"] = saved;
  }
});
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

async function withTestEnv(fn: () => Promise<void> | void) {
  const keys = [
    "OAUTH_TOKEN_ENCRYPTION_KEY",
    "OAUTH_MODRATOR_BASE_URL",
    "OAUTH_KASSEBNI_BASE_URL",
    "OAUTH_APP_MODRATOR_CLIENT_SECRET",
    "OAUTH_APP_MODRATOR_REDIRECT_URIS",
    "OAUTH_MODRATOR_CLIENT_SECRET",
  ];
  const saved: Record<string, string | undefined> = {};
  for (const key of keys) saved[key] = process.env[key];
  process.env["OAUTH_TOKEN_ENCRYPTION_KEY"] = TEST_ENC_KEY;
  process.env["OAUTH_MODRATOR_BASE_URL"] = "https://modrator.example.com";
  process.env["OAUTH_KASSEBNI_BASE_URL"] = "https://kassebni.example.com";
  process.env["OAUTH_APP_MODRATOR_CLIENT_SECRET"] = "modrator-top-secret-value";
  process.env["OAUTH_APP_MODRATOR_REDIRECT_URIS"] = "https://modrator.example.com/oauth/callback";
  process.env["OAUTH_MODRATOR_CLIENT_SECRET"] = "dafter-at-modrator-secret";
  try {
    await fn();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test("PKCE S256 generates and verifies valid pairs and rejects tampered verifiers", async () => {
  const pair = await generatePkcePair();
  assert.equal(pair.codeChallengeMethod, "S256");
  assert.equal(await verifyPkceS256(pair.codeVerifier, pair.codeChallenge), true);
  assert.equal(await verifyPkceS256(`${pair.codeVerifier}x`, pair.codeChallenge), false);
  assert.equal(await verifyPkceS256("short", pair.codeChallenge), false);
});

test("AES-256-GCM encrypts and decrypts OAuth secrets and rejects tampering or wrong key", async () => {
  const secret = "dft_oat_sensitive_token_12345";
  const cipher = await encryptOAuthSecret(secret, TEST_ENC_KEY);
  assert.ok(!cipher.includes(secret));
  assert.equal(await decryptOAuthSecret(cipher, TEST_ENC_KEY), secret);
  await assert.rejects(() =>
    decryptOAuthSecret(cipher, "wrong-encryption-key-with-more-than-32-characters-999"),
  );
  await assert.rejects(() => decryptOAuthSecret(`${cipher}A`, TEST_ENC_KEY));
});

test("Basic Auth parser decodes credentials and rejects non-Basic headers", () => {
  const encoded = btoa("modrator:secret%3Avalue");
  assert.deepEqual(parseBasicAuthHeader(`Basic ${encoded}`), {
    clientId: "modrator",
    clientSecret: "secret:value",
  });
  assert.equal(parseBasicAuthHeader("Bearer abc"), null);
});

test("outbound OAuth applies Basic, POST, and no-secret token endpoint authentication correctly", () => {
  const base = {
    appId: "oauthp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    name: "Auth method test",
    clientAuthorizeUrl: "https://identity.example/authorize",
    clientTokenUrl: "https://identity.example/token",
    clientRevokeUrl: null,
    outboundClientId: "client:id",
    outboundClientSecret: "secret:value",
    defaultOutboundScopes: ["openid"],
    pkceMethod: "S256" as const,
    managed: true,
  };

  const basicForm = new URLSearchParams({ grant_type: "authorization_code" });
  const basicHeaders = applyTokenEndpointAuth(basicForm, {
    ...base,
    tokenEndpointAuthMethod: "client_secret_basic",
  });
  assert.equal(basicHeaders.get("authorization"), `Basic ${btoa("client%3Aid:secret%3Avalue")}`);
  assert.equal(basicForm.has("client_id"), false);
  assert.equal(basicForm.has("client_secret"), false);

  const postForm = new URLSearchParams({ grant_type: "authorization_code" });
  const postHeaders = applyTokenEndpointAuth(postForm, {
    ...base,
    tokenEndpointAuthMethod: "client_secret_post",
  });
  assert.equal(postHeaders.has("authorization"), false);
  assert.equal(postForm.get("client_id"), "client:id");
  assert.equal(postForm.get("client_secret"), "secret:value");

  const publicForm = new URLSearchParams({
    grant_type: "authorization_code",
    client_secret: "old",
  });
  const publicHeaders = applyTokenEndpointAuth(publicForm, {
    ...base,
    outboundClientSecret: null,
    tokenEndpointAuthMethod: "none",
  });
  assert.equal(publicHeaders.has("authorization"), false);
  assert.equal(publicForm.get("client_id"), "client:id");
  assert.equal(publicForm.has("client_secret"), false);
});

test("Approved apps registry allows Modrator and Kassebni and rejects unknown apps or redirect URIs", async () => {
  await withTestEnv(() => {
    assert.equal(findApprovedAppByServerClientId("modrator")?.appId, "modrator");
    assert.equal(findApprovedAppByServerClientId("kassebni")?.appId, "kassebni");
    assert.equal(findApprovedAppByServerClientId("unknown_app"), null);

    const modrator = getApprovedAppConfig("modrator");
    assert.equal(
      isRedirectUriAllowed(modrator, "https://modrator.example.com/oauth/callback"),
      true,
    );
    assert.equal(isRedirectUriAllowed(modrator, "https://evil.example.com/oauth/callback"), false);
    assert.equal(
      isRedirectUriAllowed(modrator, "http://modrator.example.com/oauth/callback"),
      false,
    );
    assert.equal(validateRequestedScopes(modrator, "integration.connect orders.read").ok, true);
    assert.equal(validateRequestedScopes(modrator, "admin.root").ok, false);
    const readOnlyClient = { ...modrator, allowedScopes: ["orders.read"] as const };
    assert.deepEqual(validateRequestedScopes(readOnlyClient, null), {
      ok: false,
      error: "invalid_scope",
    });
    assert.equal(
      isRedirectUriAllowed(modrator, "https://modrator.example.com:443/oauth/callback"),
      false,
    );
  });
});

test("OAuth issuer ignores untrusted production Host and Metadata uses the configured canonical origin", () => {
  const keys = [
    "NODE_ENV",
    "OAUTH_ISSUER_URL",
    "VERCEL",
    "VERCEL_ENV",
    "VERCEL_URL",
    "VERCEL_PROJECT_PRODUCTION_URL",
    "CF_PAGES_URL",
    "CF_PAGES_CANONICAL_URL",
    "DEPLOY_PRIME_URL",
    "URL",
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    process.env["NODE_ENV"] = "production";
    const attackerRequest = new Request("https://attacker.example/path", {
      headers: { host: "attacker.example", "x-forwarded-host": "attacker.example" },
    });
    assert.equal(resolveOAuthIssuer(attackerRequest), null);

    process.env["OAUTH_ISSUER_URL"] = "https://oauth.daftar.example";
    const issuer = resolveOAuthIssuer(attackerRequest);
    assert.equal(issuer, "https://oauth.daftar.example");
    const metadata = getOAuthServerMetadata(issuer!);
    assert.equal(metadata.issuer, issuer);
    assert.equal(metadata.authorization_endpoint, `${issuer}/oauth/authorize`);
    assert.equal(metadata.token_endpoint, `${issuer}/api/public/oauth/token`);
    assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key]!;
    }
  }
});

test("Database-managed OAuth clients enforce their own redirect, scopes, secret hash and active state", async () => {
  await withTestEnv(async () => {
    const db = createInMemoryOAuthDb();
    const secret = "dft_secret_dynamic_client_test_only";
    db.tables["oauth_server_clients"]!.push({
      id: "managed-client-id",
      app_id: "partner_test_001",
      name: "Partner Test",
      description: "",
      client_id: "dft_client_partner_test",
      secret_hash: await sha256Hex(secret),
      redirect_uris: ["https://partner.example.com/oauth/callback"],
      allowed_scopes: ["integration.connect", "orders.read"],
      is_active: true,
      is_public: false,
    });
    const pkce = await generatePkcePair();
    const valid = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "dft_client_partner_test",
        redirectUri: "https://partner.example.com/oauth/callback",
        scope: "integration.connect orders.read",
        state: "partner-test-state-1234",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(valid.ok, true);
    if (!valid.ok) return;

    const wrongRedirect = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "dft_client_partner_test",
        redirectUri: "https://attacker.example.com/callback",
        scope: "integration.connect",
        state: "partner-test-state-1234",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(wrongRedirect.ok, false);

    const whitespaceRedirect = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "dft_client_partner_test",
        redirectUri: " https://partner.example.com/oauth/callback ",
        scope: "integration.connect",
        state: "partner-test-state-1234",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(whitespaceRedirect.ok, false);

    const wrongScope = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "dft_client_partner_test",
        redirectUri: "https://partner.example.com/oauth/callback",
        scope: "orders.write",
        state: "partner-test-state-1234",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(wrongScope.ok, false);

    const issued = await issueAuthorizationCode({ userId: USER_A, validated: valid }, db);
    const denied = await exchangeAuthorizationCode(
      {
        clientId: "dft_client_partner_test",
        clientSecret: "wrong-secret",
        code: issued.code,
        redirectUri: "https://partner.example.com/oauth/callback",
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(denied.ok, false);

    const accepted = await exchangeAuthorizationCode(
      {
        clientId: "dft_client_partner_test",
        clientSecret: secret,
        code: issued.code,
        redirectUri: "https://partner.example.com/oauth/callback",
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(accepted.ok, true);

    db.tables["oauth_server_clients"]![0]!["is_active"] = false;
    const disabled = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "dft_client_partner_test",
        redirectUri: "https://partner.example.com/oauth/callback",
        scope: "integration.connect",
        state: "partner-test-state-1234",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(disabled.ok, false);
  });
});

test("managed OAuth Confidential client stores its secret encrypted and completes authorization", async () => {
  await withTestEnv(async () => {
    const db = createInMemoryOAuthDb();
    const created = await createManagedOAuthClient(
      USER_A,
      {
        name: "Confidential integration test",
        description: "test client",
        redirectUris: ["https://confidential.example.com/callback"],
        allowedScopes: ["integration.connect"],
        isActive: true,
        isPublic: false,
      },
      db,
    );
    assert.equal(created.client.isPublic, false);
    assert.ok(created.clientSecret);
    const stored = db.tables["oauth_server_clients"]![0]!;
    assert.notEqual(stored["secret_ciphertext"], created.clientSecret);
    assert.equal(
      await decryptOAuthSecret(String(stored["secret_ciphertext"]), TEST_ENC_KEY),
      created.clientSecret,
    );
    assert.equal(stored["secret_hash"], await sha256Hex(created.clientSecret!));

    const pkce = await generatePkcePair();
    const validated = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: created.client.clientId,
        redirectUri: "https://confidential.example.com/callback",
        scope: "integration.connect",
        state: "confidential-client-state-123",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(validated.ok, true);
    if (!validated.ok) return;
    const issued = await issueAuthorizationCode({ userId: USER_A, validated }, db);
    const exchanged = await exchangeAuthorizationCode(
      {
        clientId: created.client.clientId,
        clientSecret: created.clientSecret,
        code: issued.code,
        redirectUri: "https://confidential.example.com/callback",
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(exchanged.ok, true);
  });
});

test("Dafter OAuth Server enforces PKCE, prevents code replay, rotates & revokes tokens", async () => {
  await withTestEnv(async () => {
    const db = createInMemoryOAuthDb();
    const pkce = await generatePkcePair();
    const redirectUri = "https://modrator.example.com/oauth/callback";

    const invalidClient = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "rogue-app",
        redirectUri,
        scope: "integration.connect",
        state: "csrf-state-12345678",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(invalidClient.ok, false);
    if (!invalidClient.ok) assert.equal(invalidClient.safeRedirectErrorUrl, null);

    const validated = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "modrator",
        redirectUri,
        scope: "integration.connect orders.read",
        state: "csrf-state-12345678",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const issued = await issueAuthorizationCode({ userId: USER_A, validated }, db);
    assert.ok(issued.redirectUrl.includes("state=csrf-state-12345678"));

    const badSecret = await exchangeAuthorizationCode(
      {
        clientId: "modrator",
        clientSecret: "wrong-secret",
        code: issued.code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(badSecret.ok, false);

    const tokens = await exchangeAuthorizationCode(
      {
        clientId: "modrator",
        clientSecret: "modrator-top-secret-value",
        code: issued.code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(tokens.ok, true);
    if (!tokens.ok) return;
    assert.equal(tokens.body.token_type, "Bearer");
    assert.match(tokens.body.access_token, /^dft_oat_/);
    assert.match(tokens.body.refresh_token, /^dft_ort_/);

    assert.equal((await verifyOAuthAccessToken(tokens.body.access_token, db)).active, true);
    const introspected = await introspectServerToken(
      {
        clientId: "modrator",
        clientSecret: "modrator-top-secret-value",
        token: tokens.body.access_token,
      },
      db,
    );
    assert.equal(introspected.ok && introspected.body.active, true);

    const refreshed = await refreshServerToken(
      {
        clientId: "modrator",
        clientSecret: "modrator-top-secret-value",
        refreshToken: tokens.body.refresh_token,
      },
      db,
    );
    assert.equal(refreshed.ok, true);
    if (!refreshed.ok) return;
    assert.notEqual(refreshed.body.access_token, tokens.body.access_token);
    assert.equal((await verifyOAuthAccessToken(tokens.body.access_token, db)).active, false);
    assert.equal((await verifyOAuthAccessToken(refreshed.body.access_token, db)).active, true);

    // Replaying authorization code fails and revokes tokens issued from it
    const replayCode = await exchangeAuthorizationCode(
      {
        clientId: "modrator",
        clientSecret: "modrator-top-secret-value",
        code: issued.code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(replayCode.ok, false);
    assert.equal((await verifyOAuthAccessToken(refreshed.body.access_token, db)).active, false);
  });
});

test("Dafter OAuth Server revokes entire token family on refresh replay and supports revocation", async () => {
  await withTestEnv(async () => {
    const db = createInMemoryOAuthDb();
    const pkce = await generatePkcePair();
    const redirectUri = "https://kassebni.example.com/oauth/callback";
    const validated = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: "kassebni",
        redirectUri,
        scope: "integration.connect",
        state: "kassebni-state-99999",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: "S256",
      },
      db,
    );
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const issued = await issueAuthorizationCode({ userId: USER_A, validated }, db);
    const first = await exchangeAuthorizationCode(
      {
        clientId: "kassebni",
        code: issued.code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      },
      db,
    );
    assert.equal(first.ok, true);
    if (!first.ok) return;

    const second = await refreshServerToken(
      { clientId: "kassebni", refreshToken: first.body.refresh_token },
      db,
    );
    assert.equal(second.ok, true);
    if (!second.ok) return;

    const reuse = await refreshServerToken(
      { clientId: "kassebni", refreshToken: first.body.refresh_token },
      db,
    );
    assert.equal(reuse.ok, false);
    assert.equal((await verifyOAuthAccessToken(second.body.access_token, db)).active, false);

    const revoked = await revokeServerToken(
      { clientId: "kassebni", token: second.body.access_token },
      db,
    );
    assert.equal(revoked.ok, true);
  });
});

test("Dafter OAuth Client handles connect, CSRF isolation, encrypted storage, refresh & disconnect", async () => {
  await withTestEnv(async () => {
    const db = createInMemoryOAuthDb();
    const started = await startOutboundOAuth(
      { userId: USER_A, appId: "modrator", origin: "https://dafter.example.com" },
      db,
    );
    assert.equal(started.ok, true);
    if (!started.ok) return;

    const authUrl = new URL(started.authorizeUrl);
    assert.equal(authUrl.origin, "https://modrator.example.com");
    assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
    const challengeSent = authUrl.searchParams.get("code_challenge")!;

    const csrfAttempt = await completeOutboundOAuth(
      { userId: USER_B, code: "ext_code_1", state: started.state },
      { db },
    );
    assert.equal(csrfAttempt.ok, false);

    let revokedRemote = false;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = new URLSearchParams(String(init?.body ?? ""));
      if (url.endsWith("/token")) {
        const grant = body.get("grant_type");
        if (grant === "authorization_code") {
          const verifier = body.get("code_verifier") ?? "";
          assert.equal(await computePkceS256Challenge(verifier), challengeSent);
          return new Response(
            JSON.stringify({
              access_token: "partner_access_1",
              refresh_token: "partner_refresh_1",
              expires_in: 30,
              scope: "integration.connect",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (grant === "refresh_token" && body.get("refresh_token") === "partner_refresh_1") {
          return new Response(
            JSON.stringify({
              access_token: "partner_access_2",
              refresh_token: "partner_refresh_2",
              expires_in: 3600,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
      }
      if (url.endsWith("/revoke")) {
        revokedRemote = true;
        return new Response(JSON.stringify({ revoked: true }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const completed = await completeOutboundOAuth(
      { userId: USER_A, code: "ext_code_1", state: started.state },
      { db, fetchImpl: mockFetch },
    );
    assert.equal(completed.ok, true);

    const secretRow = db.tables["oauth_connection_secrets"]![0]!;
    assert.ok(!String(secretRow["access_token_ciphertext"]).includes("partner_access_1"));
    assert.ok(!String(secretRow["refresh_token_ciphertext"]).includes("partner_refresh_1"));

    const replayState = await completeOutboundOAuth(
      { userId: USER_A, code: "ext_code_1", state: started.state },
      { db, fetchImpl: mockFetch },
    );
    assert.equal(replayState.ok, false);

    const listA = await listWorkspaceIntegrations(USER_A, db);
    assert.equal(listA.find((i) => i.appId === "modrator")?.status, "connected");
    assert.equal(listA.find((i) => i.appId === "kassebni")?.status, "disconnected");
    const listB = await listWorkspaceIntegrations(USER_B, db);
    assert.equal(listB.find((i) => i.appId === "modrator")?.status, "disconnected");

    const workspaceId = db.tables["api_workspaces"]!.find((w) => w["owner_user_id"] === USER_A)![
      "id"
    ];
    db.tables["oauth_connections"]!.push({
      id: "independent-inbound-grant",
      workspace_id: workspaceId,
      owner_user_id: USER_A,
      app_id: "modrator",
      direction: "inbound",
      status: "connected",
      revoked_at: null,
    });
    const validToken = await getValidOutboundAccessToken(
      { workspaceId, ownerUserId: USER_A, appId: "modrator" },
      { db, fetchImpl: mockFetch },
    );
    assert.deepEqual(validToken, { ok: true, accessToken: "partner_access_2" });

    const disconnected = await disconnectAppIntegration(
      { userId: USER_A, appId: "modrator" },
      { db, fetchImpl: mockFetch },
    );
    assert.equal(disconnected.ok, true);
    assert.equal(revokedRemote, true);
    assert.equal(db.tables["oauth_connection_secrets"]!.length, 0);
    assert.equal(
      db.tables["oauth_connections"]!.find((row) => row["id"] === "independent-inbound-grant")![
        "status"
      ],
      "connected",
      "disconnecting outbound OAuth must preserve the independent inbound server grant",
    );
    const listAfter = await listWorkspaceIntegrations(USER_A, db);
    assert.equal(listAfter.find((i) => i.appId === "modrator")?.status, "disconnected");
  });
});

test("Admin OAuth provider test exchanges a code but never persists or returns its token", async () => {
  await withTestEnv(async () => {
    const db = createInMemoryOAuthDb();
    const appId = `oauthp_${"a".repeat(32)}`;
    db.tables["oauth_client_providers"]!.push({
      id: crypto.randomUUID(),
      app_id: appId,
      name: "Test identity provider",
      description: "deterministic test provider",
      logo_url: null,
      issuer_url: "https://identity.example",
      discovery_url: null,
      authorization_url: "https://identity.example/authorize",
      token_url: "https://identity.example/token",
      revocation_url: null,
      client_id: "test-client-id",
      client_secret_ciphertext: await encryptOAuthSecret("test-client-secret", TEST_ENC_KEY),
      token_endpoint_auth_method: "client_secret_basic",
      pkce_method: "S256",
      scopes: ["openid", "profile"],
      status: "draft",
      last_tested_at: null,
      last_test_ok: null,
      last_test_error: null,
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const queryType = url.searchParams.get("type");
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: queryType === "A" ? [{ type: 1, data: "8.8.8.8" }] : [],
        }),
        { status: 200, headers: { "content-type": "application/dns-json" } },
      );
    }) as typeof fetch;
    try {
      const started = await startOutboundOAuth(
        { userId: USER_A, appId, origin: "https://dafter.example.com", testConnection: true },
        db,
      );
      assert.equal(started.ok, true);
      if (!started.ok) return;
      const mockTokenFetch: typeof fetch = async (_input, init) => {
        const headers = new Headers(init?.headers);
        assert.match(headers.get("authorization") ?? "", /^Basic /);
        assert.equal(new URLSearchParams(String(init?.body ?? "")).has("client_secret"), false);
        return new Response(
          JSON.stringify({ access_token: "must-not-persist-or-return", expires_in: 3600 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      };
      const completed = await completeOutboundOAuth(
        { userId: USER_A, code: "authorization-code", state: started.state },
        { db, fetchImpl: mockTokenFetch },
      );
      assert.deepEqual(completed, {
        ok: true,
        appId,
        appName: "Test identity provider",
        testConnection: true,
      });
      assert.equal(JSON.stringify(completed).includes("must-not-persist-or-return"), false);
      assert.equal(db.tables["oauth_connection_secrets"]!.length, 0);
      assert.equal(db.tables["oauth_connections"]!.length, 0);
      assert.equal(db.tables["oauth_client_providers"]![0]!["last_test_ok"], true);
      assert.equal(db.tables["oauth_client_providers"]![0]!["status"], "ready");
      assert.equal(
        (await listWorkspaceIntegrations(USER_A, db)).some(
          (integration) => integration.appId === appId,
        ),
        false,
        "unactivated providers must not be listed to users",
      );
      db.tables["oauth_client_providers"]![0]!["status"] = "active";
      assert.equal(
        (await listWorkspaceIntegrations(USER_A, db)).some(
          (integration) => integration.appId === appId,
        ),
        true,
        "successfully tested and activated providers become available to users",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
