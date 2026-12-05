import {
  APPROVED_APP_IDS,
  isApprovedAppId,
  type IntegrationStatus,
  type IntegrationSummary,
} from "./apps";
import {
  decryptOAuthSecret,
  encryptOAuthSecret,
  generatePkcePair,
  randomBase64Url,
  sha256Hex,
} from "./crypto";
import {
  getApprovedAppConfig,
  normalizeExactRedirectUri,
  resolveOAuthEncryptionKey,
} from "./registry.server";
import {
  getOutboundOAuthProviderConfig,
  listActiveOAuthClientProviders,
  recordOAuthProviderTestResult,
} from "./providers.server";
import { validateWebhookUrl } from "@/lib/webhook-security";
import {
  ensureUserWorkspace,
  getAdminDb,
  logOAuthAuditEvent,
  type AdminDb,
} from "./workspace.server";

export const CLIENT_STATE_TTL_SECONDS = 10 * 60; // 10 minutes

type OutboundConfig = {
  appId: string;
  name: string;
  clientAuthorizeUrl: string | null;
  clientTokenUrl: string | null;
  clientRevokeUrl: string | null;
  outboundClientId: string;
  outboundClientSecret: string | null;
  defaultOutboundScopes: readonly string[];
  tokenEndpointAuthMethod: "client_secret_basic" | "client_secret_post" | "none";
  pkceMethod: "S256" | "none";
  managed: boolean;
  status?: string;
};

async function resolveOutboundConfig(
  appId: string,
  db: AdminDb,
  allowInactive = false,
): Promise<OutboundConfig | null> {
  if (isApprovedAppId(appId)) {
    const app = getApprovedAppConfig(appId);
    return {
      appId: app.appId,
      name: app.name,
      clientAuthorizeUrl: app.clientAuthorizeUrl,
      clientTokenUrl: app.clientTokenUrl,
      clientRevokeUrl: app.clientRevokeUrl,
      outboundClientId: app.outboundClientId,
      outboundClientSecret: app.outboundClientSecret,
      defaultOutboundScopes: app.defaultOutboundScopes,
      tokenEndpointAuthMethod: app.outboundClientSecret ? "client_secret_post" : "none",
      pkceMethod: "S256",
      managed: false,
    };
  }
  const provider = await getOutboundOAuthProviderConfig(appId, db, allowInactive);
  if (!provider) return null;
  return {
    appId: provider.appId,
    name: provider.name,
    clientAuthorizeUrl: provider.authorizationUrl,
    clientTokenUrl: provider.tokenUrl,
    clientRevokeUrl: provider.revocationUrl,
    outboundClientId: provider.clientId,
    outboundClientSecret: provider.clientSecret,
    defaultOutboundScopes: provider.scopes,
    tokenEndpointAuthMethod: provider.tokenEndpointAuthMethod,
    pkceMethod: provider.pkceMethod,
    managed: true,
    status: provider.status,
  };
}

function encodeBasicCredentials(clientId: string, secret: string): string {
  const formEncode = (value: string) =>
    new URLSearchParams({ value }).toString().slice("value=".length);
  const bytes = new TextEncoder().encode(`${formEncode(clientId)}:${formEncode(secret)}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export function applyTokenEndpointAuth(form: URLSearchParams, config: OutboundConfig): Headers {
  const headers = new Headers({
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json",
  });
  if (config.tokenEndpointAuthMethod === "client_secret_basic") {
    if (!config.outboundClientSecret) throw new Error("oauth_provider_client_secret_required");
    headers.set(
      "authorization",
      encodeBasicCredentials(config.outboundClientId, config.outboundClientSecret),
    );
    form.delete("client_secret");
    form.delete("client_id");
  } else if (config.tokenEndpointAuthMethod === "client_secret_post") {
    if (!config.outboundClientSecret) throw new Error("oauth_provider_client_secret_required");
    form.set("client_id", config.outboundClientId);
    form.set("client_secret", config.outboundClientSecret);
  } else {
    form.set("client_id", config.outboundClientId);
    form.delete("client_secret");
  }
  return headers;
}

type ConnectionRow = {
  id: string;
  app_id: string;
  direction: "inbound" | "outbound";
  status: IntegrationStatus;
  connected_at: string | null;
  last_refreshed_at: string | null;
};

export async function listWorkspaceIntegrations(
  userId: string,
  dbArg?: AdminDb,
): Promise<IntegrationSummary[]> {
  const db = dbArg ?? (await getAdminDb());
  const workspace = await ensureUserWorkspace(db, userId);
  const { data: rows, error } = await db
    .from("oauth_connections")
    .select("id, app_id, direction, status, connected_at, last_refreshed_at")
    .eq("workspace_id", workspace.id)
    .eq("owner_user_id", userId);
  if (error) throw error;

  const list = (rows ?? []) as ConnectionRow[];
  const managedProviders = await listActiveOAuthClientProviders(db);
  const apps = [
    ...APPROVED_APP_IDS.map((appId) => {
      const config = getApprovedAppConfig(appId);
      return {
        appId,
        name: config.name,
        description: config.description,
        logoUrl: null as string | null,
        canConnect: Boolean(config.clientAuthorizeUrl && config.clientTokenUrl),
      };
    }),
    ...managedProviders.map((provider) => ({
      appId: provider.appId,
      name: provider.name,
      description: provider.description,
      logoUrl: provider.logoUrl,
      canConnect:
        provider.status === "active" && Boolean(provider.authorizationUrl && provider.tokenUrl),
    })),
  ];
  return apps.map((app) => {
    const appRows = list.filter((row) => row.app_id === app.appId && row.direction === "outbound");
    const connected = appRows.filter((row) => row.status === "connected");
    const needsReauth = appRows.some((row) => row.status === "needs_reauth");
    const status: IntegrationStatus =
      connected.length > 0 ? "connected" : needsReauth ? "needs_reauth" : "disconnected";

    const latestConnectedAt =
      connected
        .map((row) => row.connected_at)
        .filter((val): val is string => Boolean(val))
        .sort()
        .at(-1) ?? null;
    const latestRefreshedAt =
      connected
        .map((row) => row.last_refreshed_at)
        .filter((val): val is string => Boolean(val))
        .sort()
        .at(-1) ?? null;

    return {
      appId: app.appId,
      name: app.name,
      description: app.description,
      logoUrl: app.logoUrl,
      status,
      connectedAt: latestConnectedAt,
      lastRefreshedAt: latestRefreshedAt,
      canConnect: app.canConnect,
    };
  });
}

export async function startOutboundOAuth(
  params: { userId: string; appId: string; origin: string; testConnection?: boolean },
  dbArg?: AdminDb,
): Promise<
  { ok: true; authorizeUrl: string; state: string } | { ok: false; code: string; message: string }
> {
  const db = dbArg ?? (await getAdminDb());
  const config = await resolveOutboundConfig(params.appId, db, params.testConnection === true);
  if (!config || (config.managed && config.status === "disabled")) {
    return {
      ok: false,
      code: "unapproved_app",
      message: "هذا التطبيق غير معتمد أو غير متاح للربط.",
    };
  }
  if (!config.clientAuthorizeUrl || !config.clientTokenUrl) {
    return {
      ok: false,
      code: "app_not_configured",
      message: `إعدادات الربط الخاصة بتطبيق ${config.name} غير مفعّلة بعد على الخادم.`,
    };
  }

  const redirectUri = normalizeExactRedirectUri(
    `${params.origin.replace(/\/+$/, "")}/oauth/callback`,
  );
  if (!redirectUri) {
    return { ok: false, code: "invalid_origin", message: "تعذر تحديد رابط العودة الآمن." };
  }

  let authorizeEndpoint = config.clientAuthorizeUrl;
  if (config.managed) {
    try {
      authorizeEndpoint = await validateWebhookUrl(authorizeEndpoint);
      await validateWebhookUrl(config.clientTokenUrl);
    } catch {
      return {
        ok: false,
        code: "unsafe_provider_endpoint",
        message: "عنوان مزود OAuth غير آمن أو غير متاح.",
      };
    }
  }
  const workspace = await ensureUserWorkspace(db, params.userId);
  const state = randomBase64Url(32);
  const stateHash = await sha256Hex(state);
  const pkce = config.pkceMethod === "S256" ? await generatePkcePair() : null;
  const encKey = !params.testConnection || pkce ? await resolveOAuthEncryptionKey(db) : null;
  const verifierCiphertext =
    pkce && encKey ? await encryptOAuthSecret(pkce.codeVerifier, encKey) : null;
  const expiresAt = new Date(Date.now() + CLIENT_STATE_TTL_SECONDS * 1000).toISOString();

  const { error } = await db.from("oauth_client_states").insert({
    workspace_id: workspace.id,
    owner_user_id: params.userId,
    app_id: config.appId,
    state_hash: stateHash,
    code_verifier_ciphertext: verifierCiphertext,
    redirect_uri: redirectUri,
    scopes: [...config.defaultOutboundScopes],
    test_connection: params.testConnection === true,
    expires_at: expiresAt,
  });
  if (error) throw error;

  await logOAuthAuditEvent(db, {
    workspaceId: workspace.id,
    ownerUserId: params.userId,
    actorUserId: params.userId,
    appId: config.appId,
    direction: "outbound",
    eventType: "outbound_oauth_started",
  });

  const authorizeUrl = new URL(authorizeEndpoint);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", config.outboundClientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", config.defaultOutboundScopes.join(" "));
  authorizeUrl.searchParams.set("state", state);
  if (pkce) {
    authorizeUrl.searchParams.set("code_challenge", pkce.codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
  }

  return { ok: true, authorizeUrl: authorizeUrl.toString(), state };
}

type TokenExchangeResponse = {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  workspace_id?: unknown;
};

export async function completeOutboundOAuth(
  params: {
    userId: string;
    code?: string | null;
    state?: string | null;
    error?: string | null;
  },
  deps?: { db?: AdminDb; fetchImpl?: typeof fetch },
): Promise<
  | { ok: true; appId: string; appName: string; testConnection?: boolean }
  | { ok: false; code: string; message: string; testConnection?: boolean }
> {
  const state = params.state?.trim() ?? "";
  if (state.length < 8) {
    return { ok: false, code: "invalid_state", message: "جلسة الربط غير صالحة." };
  }

  const db = deps?.db ?? (await getAdminDb());
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const stateHash = await sha256Hex(state);
  const nowIso = new Date().toISOString();

  // Atomic CSRF + user-bound state consumption
  const { data: stateRow, error: stateErr } = await db
    .from("oauth_client_states")
    .update({ consumed_at: nowIso })
    .eq("state_hash", stateHash)
    .eq("owner_user_id", params.userId)
    .is("consumed_at", null)
    .select("*")
    .maybeSingle();
  if (stateErr) throw stateErr;

  if (!stateRow || Date.parse(stateRow.expires_at) <= Date.now()) {
    return {
      ok: false,
      code: "invalid_or_expired_state",
      message: "انتهت صلاحية جلسة الربط أو لم تعد صالحة. يرجى المحاولة مرة أخرى.",
    };
  }

  const testConnection = stateRow.test_connection === true;
  const config = await resolveOutboundConfig(stateRow.app_id, db, testConnection);
  if (!config || (config.managed && config.status === "disabled")) {
    if (testConnection && stateRow.app_id.startsWith("oauthp_"))
      await recordOAuthProviderTestResult(stateRow.app_id, false, "provider_not_available", db);
    return { ok: false, code: "unapproved_app", message: "تطبيق غير معتمد أو غير متاح." };
  }
  if (params.error) {
    if (testConnection && config.managed)
      await recordOAuthProviderTestResult(config.appId, false, "authorization_denied", db);
    await logOAuthAuditEvent(db, {
      workspaceId: stateRow.workspace_id,
      ownerUserId: params.userId,
      actorUserId: params.userId,
      appId: config.appId,
      direction: "outbound",
      eventType: testConnection ? "outbound_oauth_test_denied" : "outbound_oauth_denied",
      metadata: { error: params.error.slice(0, 64) },
    });
    return {
      ok: false,
      code: "access_denied",
      message: `تم إلغاء عملية الربط مع ${config.name}.`,
      ...(testConnection ? { testConnection: true as const } : {}),
    };
  }

  const code = params.code?.trim() ?? "";
  if (!code || !config.clientTokenUrl) {
    return {
      ok: false,
      code: "invalid_callback",
      message: "تعذر إتمام الربط. يرجى إعادة المحاولة.",
      ...(testConnection ? { testConnection: true as const } : {}),
    };
  }

  const encKey =
    stateRow.code_verifier_ciphertext || !testConnection
      ? await resolveOAuthEncryptionKey(db)
      : null;
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: stateRow.redirect_uri,
  });
  if (stateRow.code_verifier_ciphertext) {
    if (!encKey) throw new Error("oauth_encryption_key_unavailable");
    form.set("code_verifier", await decryptOAuthSecret(stateRow.code_verifier_ciphertext, encKey));
  }

  let response: Response;
  try {
    const tokenEndpoint = config.managed
      ? await validateWebhookUrl(config.clientTokenUrl)
      : config.clientTokenUrl;
    response = await fetchImpl(tokenEndpoint, {
      method: "POST",
      headers: applyTokenEndpointAuth(form, config),
      body: form.toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    if (testConnection && config.managed)
      await recordOAuthProviderTestResult(config.appId, false, "token_exchange_unreachable", db);
    return {
      ok: false,
      code: "token_exchange_unreachable",
      message: `تعذر التواصل مع ${config.name} لإتمام الربط.`,
      ...(testConnection ? { testConnection: true as const } : {}),
    };
  }

  if (!response.ok) {
    if (testConnection && config.managed)
      await recordOAuthProviderTestResult(config.appId, false, "token_exchange_failed", db);
    return {
      ok: false,
      code: "token_exchange_failed",
      message: `تعذر التحقق من الاتصال مع ${config.name}. يرجى المحاولة مرة أخرى.`,
      ...(testConnection ? { testConnection: true as const } : {}),
    };
  }

  const payload = (await response.json().catch(() => null)) as TokenExchangeResponse | null;
  if (!payload || typeof payload.access_token !== "string" || !payload.access_token.trim()) {
    if (testConnection && config.managed)
      await recordOAuthProviderTestResult(config.appId, false, "invalid_token_response", db);
    return {
      ok: false,
      code: "invalid_token_response",
      message: `استجابة غير صالحة من ${config.name}.`,
      ...(testConnection ? { testConnection: true as const } : {}),
    };
  }

  const expiresIn =
    typeof payload.expires_in === "number" &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
      ? Math.min(payload.expires_in, 365 * 24 * 3600)
      : 3600;
  const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const grantedScopes =
    typeof payload.scope === "string" && payload.scope.trim()
      ? payload.scope.trim().split(/\s+/)
      : Array.isArray(stateRow.scopes)
        ? stateRow.scopes
        : ["integration.connect"];

  if (testConnection) {
    if (!config.managed)
      return { ok: false, code: "invalid_test_provider", message: "تعذر اختبار هذا المزود." };
    await recordOAuthProviderTestResult(config.appId, true, null, db);
    await logOAuthAuditEvent(db, {
      workspaceId: stateRow.workspace_id,
      ownerUserId: params.userId,
      actorUserId: params.userId,
      appId: config.appId,
      direction: "outbound",
      eventType: "outbound_oauth_provider_tested",
      metadata: { scopes: grantedScopes },
    });
    return { ok: true, appId: config.appId, appName: config.name, testConnection: true };
  }

  const storageKey = encKey ?? (await resolveOAuthEncryptionKey(db));
  const accessCiphertext = await encryptOAuthSecret(payload.access_token, storageKey);
  const refreshCiphertext =
    typeof payload.refresh_token === "string" && payload.refresh_token.trim()
      ? await encryptOAuthSecret(payload.refresh_token, storageKey)
      : null;

  const { data: connection, error: connErr } = await db
    .from("oauth_connections")
    .upsert(
      {
        workspace_id: stateRow.workspace_id,
        owner_user_id: params.userId,
        app_id: config.appId,
        direction: "outbound",
        status: "connected",
        scopes: grantedScopes,
        external_account_ref:
          typeof payload.workspace_id === "string" ? payload.workspace_id.slice(0, 120) : null,
        token_expires_at: tokenExpiresAt,
        connected_at: nowIso,
        last_refreshed_at: nowIso,
        revoked_at: null,
      },
      { onConflict: "workspace_id,app_id,direction" },
    )
    .select("id")
    .single();
  if (connErr) throw connErr;

  const { error: secretErr } = await db.from("oauth_connection_secrets").upsert(
    {
      connection_id: connection.id,
      workspace_id: stateRow.workspace_id,
      owner_user_id: params.userId,
      access_token_ciphertext: accessCiphertext,
      refresh_token_ciphertext: refreshCiphertext,
    },
    { onConflict: "connection_id" },
  );
  if (secretErr) throw secretErr;

  await logOAuthAuditEvent(db, {
    workspaceId: stateRow.workspace_id,
    ownerUserId: params.userId,
    actorUserId: params.userId,
    appId: config.appId,
    direction: "outbound",
    eventType: "outbound_oauth_connected",
    metadata: { scopes: grantedScopes },
  });

  return { ok: true, appId: config.appId, appName: config.name };
}

export async function refreshOutboundConnection(
  params: { workspaceId: string; ownerUserId: string; appId: string },
  deps?: { db?: AdminDb; fetchImpl?: typeof fetch },
): Promise<{ ok: true; accessToken: string } | { ok: false; code: string }> {
  const db = deps?.db ?? (await getAdminDb());
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const config = await resolveOutboundConfig(params.appId, db);
  if (!config?.clientTokenUrl) return { ok: false, code: "app_not_configured" };

  const { data: conn } = await db
    .from("oauth_connections")
    .select("id, status")
    .eq("workspace_id", params.workspaceId)
    .eq("owner_user_id", params.ownerUserId)
    .eq("app_id", params.appId)
    .eq("direction", "outbound")
    .maybeSingle();
  if (!conn || conn.status !== "connected") return { ok: false, code: "not_connected" };

  const { data: secretRow } = await db
    .from("oauth_connection_secrets")
    .select("refresh_token_ciphertext")
    .eq("connection_id", conn.id)
    .maybeSingle();
  if (!secretRow?.refresh_token_ciphertext) return { ok: false, code: "missing_refresh_token" };

  const encKey = await resolveOAuthEncryptionKey(db);
  const refreshToken = await decryptOAuthSecret(secretRow.refresh_token_ciphertext, encKey);
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  const tokenEndpoint = config.managed
    ? await validateWebhookUrl(config.clientTokenUrl).catch(() => null)
    : config.clientTokenUrl;
  if (!tokenEndpoint) return { ok: false, code: "unsafe_provider_endpoint" };
  const response = await fetchImpl(tokenEndpoint, {
    method: "POST",
    headers: applyTokenEndpointAuth(form, config),
    body: form.toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);

  if (!response || !response.ok) {
    if (response && (response.status === 400 || response.status === 401)) {
      await db.from("oauth_connections").update({ status: "needs_reauth" }).eq("id", conn.id);
    }
    return { ok: false, code: "refresh_failed" };
  }

  const payload = (await response.json().catch(() => null)) as TokenExchangeResponse | null;
  if (!payload || typeof payload.access_token !== "string" || !payload.access_token.trim()) {
    return { ok: false, code: "invalid_token_response" };
  }

  const expiresIn =
    typeof payload.expires_in === "number" &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
      ? Math.min(payload.expires_in, 365 * 24 * 3600)
      : 3600;
  const nowIso = new Date().toISOString();
  const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const nextRefreshCipher =
    typeof payload.refresh_token === "string" && payload.refresh_token.trim()
      ? await encryptOAuthSecret(payload.refresh_token, encKey)
      : secretRow.refresh_token_ciphertext;

  await db
    .from("oauth_connection_secrets")
    .update({
      access_token_ciphertext: await encryptOAuthSecret(payload.access_token, encKey),
      refresh_token_ciphertext: nextRefreshCipher,
    })
    .eq("connection_id", conn.id);

  await db
    .from("oauth_connections")
    .update({ token_expires_at: tokenExpiresAt, last_refreshed_at: nowIso })
    .eq("id", conn.id);

  await logOAuthAuditEvent(db, {
    workspaceId: params.workspaceId,
    ownerUserId: params.ownerUserId,
    appId: params.appId,
    direction: "outbound",
    eventType: "outbound_tokens_refreshed",
  });

  return { ok: true, accessToken: payload.access_token };
}

export async function getValidOutboundAccessToken(
  params: { workspaceId: string; ownerUserId: string; appId: string },
  deps?: { db?: AdminDb; fetchImpl?: typeof fetch },
): Promise<{ ok: true; accessToken: string } | { ok: false; code: string }> {
  const db = deps?.db ?? (await getAdminDb());
  const { data: conn } = await db
    .from("oauth_connections")
    .select("id, status, token_expires_at")
    .eq("workspace_id", params.workspaceId)
    .eq("owner_user_id", params.ownerUserId)
    .eq("app_id", params.appId)
    .eq("direction", "outbound")
    .maybeSingle();
  if (!conn || conn.status !== "connected") return { ok: false, code: "not_connected" };

  const expMs = conn.token_expires_at ? Date.parse(conn.token_expires_at) : 0;
  if (expMs > Date.now() + 60_000) {
    const { data: secretRow } = await db
      .from("oauth_connection_secrets")
      .select("access_token_ciphertext")
      .eq("connection_id", conn.id)
      .maybeSingle();
    if (!secretRow?.access_token_ciphertext) return { ok: false, code: "missing_access_token" };
    const accessToken = await decryptOAuthSecret(
      secretRow.access_token_ciphertext,
      await resolveOAuthEncryptionKey(db),
    );
    return { ok: true, accessToken };
  }
  return refreshOutboundConnection(params, deps);
}

export async function disconnectAppIntegration(
  params: { userId: string; appId: string },
  deps?: { db?: AdminDb; fetchImpl?: typeof fetch },
): Promise<{ ok: true; appId: string } | { ok: false; code: string; message: string }> {
  const db = deps?.db ?? (await getAdminDb());
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const workspace = await ensureUserWorkspace(db, params.userId);
  const config = await resolveOutboundConfig(params.appId, db, true);
  if (!config) return { ok: false, code: "unapproved_app", message: "هذا التطبيق غير معتمد." };
  const nowIso = new Date().toISOString();

  // 1. Revoke & wipe outbound client secrets if present
  const { data: outboundConn } = await db
    .from("oauth_connections")
    .select("id")
    .eq("workspace_id", workspace.id)
    .eq("owner_user_id", params.userId)
    .eq("app_id", config.appId)
    .eq("direction", "outbound")
    .maybeSingle();

  if (outboundConn) {
    const { data: secretRow } = await db
      .from("oauth_connection_secrets")
      .select("access_token_ciphertext, refresh_token_ciphertext")
      .eq("connection_id", outboundConn.id)
      .maybeSingle();

    if (secretRow && config.clientRevokeUrl) {
      try {
        const encKey = await resolveOAuthEncryptionKey(db);
        const tokenToRevoke = secretRow.refresh_token_ciphertext
          ? await decryptOAuthSecret(secretRow.refresh_token_ciphertext, encKey)
          : await decryptOAuthSecret(secretRow.access_token_ciphertext, encKey);
        const revokeEndpoint = config.managed
          ? await validateWebhookUrl(config.clientRevokeUrl)
          : config.clientRevokeUrl;
        const form = new URLSearchParams({ token: tokenToRevoke });
        await fetchImpl(revokeEndpoint, {
          method: "POST",
          headers: applyTokenEndpointAuth(form, config),
          body: form.toString(),
          redirect: "manual",
          signal: AbortSignal.timeout(5_000),
        }).catch(() => undefined);
      } catch {
        // Best-effort remote revoke; local wipe always completes
      }
    }

    await db.from("oauth_connection_secrets").delete().eq("connection_id", outboundConn.id);
    await db
      .from("oauth_connections")
      .update({ status: "disconnected", revoked_at: nowIso, token_expires_at: null })
      .eq("id", outboundConn.id);
  }

  // Outbound disconnect must never revoke an independent inbound Server grant.
  await logOAuthAuditEvent(db, {
    workspaceId: workspace.id,
    ownerUserId: params.userId,
    actorUserId: params.userId,
    appId: config.appId,
    direction: "outbound",
    eventType: "integration_disconnected",
  });

  return { ok: true, appId: config.appId };
}
