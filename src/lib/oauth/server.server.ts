import type { OAuthScope } from "./apps";
import { generatePrefixedToken, isValidPkceChallenge, sha256Hex, verifyPkceS256 } from "./crypto";
import {
  isRedirectUriAllowed,
  normalizeExactRedirectUri,
  resolveOAuthServerClient,
  validateRequestedScopes,
  verifyOAuthClientSecret,
  type ApprovedAppServerConfig,
} from "./registry.server";
import {
  ensureUserWorkspace,
  getAdminDb,
  logOAuthAuditEvent,
  type AdminDb,
} from "./workspace.server";

export const AUTH_CODE_TTL_SECONDS = 5 * 60; // 5 minutes
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export type AuthorizeRequestInput = {
  responseType: string | null | undefined;
  clientId: string | null | undefined;
  redirectUri: string | null | undefined;
  scope: string | null | undefined;
  state: string | null | undefined;
  codeChallenge: string | null | undefined;
  codeChallengeMethod: string | null | undefined;
};

export type ValidatedAuthorizeRequest = {
  ok: true;
  app: ApprovedAppServerConfig;
  redirectUri: string;
  scopes: OAuthScope[];
  state: string;
  codeChallenge: string;
};

export type InvalidAuthorizeRequest = {
  ok: false;
  error: string;
  errorDescription: string;
  /** Only set when BOTH client_id and redirect_uri are verified against the server allowlist */
  safeRedirectErrorUrl: string | null;
};

function buildErrorRedirect(
  redirectUri: string,
  error: string,
  state: string | null | undefined,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  if (state) url.searchParams.set("state", state);
  return url.toString();
}

export function validateAuthorizationRequest(
  input: AuthorizeRequestInput,
  dbArg?: AdminDb,
): Promise<ValidatedAuthorizeRequest | InvalidAuthorizeRequest> {
  return validateAuthorizationRequestAsync(input, dbArg);
}

async function validateAuthorizationRequestAsync(
  input: AuthorizeRequestInput,
  dbArg?: AdminDb,
): Promise<ValidatedAuthorizeRequest | InvalidAuthorizeRequest> {
  const clientId = input.clientId?.trim() ?? "";
  const db = dbArg ?? (await getAdminDb());
  const app = (await resolveOAuthServerClient(clientId, db)).app;
  if (!app) {
    return {
      ok: false,
      error: "unauthorized_client",
      errorDescription: "التطبيق الطالب غير معتمد في Dafter.",
      safeRedirectErrorUrl: null,
    };
  }

  const rawRedirect = input.redirectUri ?? "";
  const normalizedRedirect = normalizeExactRedirectUri(rawRedirect);
  if (!normalizedRedirect || !isRedirectUriAllowed(app, normalizedRedirect)) {
    return {
      ok: false,
      error: "invalid_redirect_uri",
      errorDescription: "رابط العودة (Redirect URI) غير مسجل لهذا التطبيق.",
      safeRedirectErrorUrl: null,
    };
  }

  const state = input.state?.trim() ?? "";
  if (state.length < 8 || state.length > 512) {
    return {
      ok: false,
      error: "invalid_request",
      errorDescription: "معامل الحماية state غير صالح أو مفقود.",
      safeRedirectErrorUrl: buildErrorRedirect(
        normalizedRedirect,
        "invalid_request",
        state || null,
      ),
    };
  }

  if (input.responseType?.trim() !== "code") {
    return {
      ok: false,
      error: "unsupported_response_type",
      errorDescription: "نوع الاستجابة غير مدعوم.",
      safeRedirectErrorUrl: buildErrorRedirect(
        normalizedRedirect,
        "unsupported_response_type",
        state,
      ),
    };
  }

  const challenge = input.codeChallenge?.trim() ?? "";
  const method = input.codeChallengeMethod?.trim() ?? "";
  if (method !== "S256" || !isValidPkceChallenge(challenge)) {
    return {
      ok: false,
      error: "invalid_request",
      errorDescription: "يلزم استخدام PKCE بطريقة S256.",
      safeRedirectErrorUrl: buildErrorRedirect(normalizedRedirect, "invalid_request", state),
    };
  }

  const scopeCheck = validateRequestedScopes(app, input.scope);
  if (!scopeCheck.ok) {
    return {
      ok: false,
      error: "invalid_scope",
      errorDescription: "الصلاحيات المطلوبة غير معتمدة.",
      safeRedirectErrorUrl: buildErrorRedirect(normalizedRedirect, "invalid_scope", state),
    };
  }

  return {
    ok: true,
    app,
    redirectUri: normalizedRedirect,
    scopes: scopeCheck.scopes,
    state,
    codeChallenge: challenge,
  };
}

async function authenticateClientCredentials(
  clientId: string,
  clientSecret: string | null | undefined,
  db: AdminDb,
): Promise<{ ok: true; app: ApprovedAppServerConfig } | { ok: false; error: string }> {
  const app = (await resolveOAuthServerClient(clientId, db)).app;
  if (!app) return { ok: false, error: "invalid_client" };
  if (!(await verifyOAuthClientSecret(app, clientSecret))) {
    return { ok: false, error: "invalid_client" };
  }
  return { ok: true, app };
}

export async function issueAuthorizationCode(
  params: {
    userId: string;
    validated: ValidatedAuthorizeRequest;
  },
  dbArg?: AdminDb,
): Promise<{ redirectUrl: string; code: string }> {
  const db = dbArg ?? (await getAdminDb());
  const workspace = await ensureUserWorkspace(db, params.userId);
  const code = generatePrefixedToken("dft_oac", 32);
  const codeHash = await sha256Hex(code);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString();

  const { error } = await db.from("oauth_authorization_codes").insert({
    workspace_id: workspace.id,
    owner_user_id: params.userId,
    app_id: params.validated.app.appId,
    client_id: params.validated.app.serverClientId,
    code_hash: codeHash,
    redirect_uri: params.validated.redirectUri,
    scopes: params.validated.scopes,
    code_challenge: params.validated.codeChallenge,
    code_challenge_method: "S256",
    expires_at: expiresAt,
  });
  if (error) throw error;

  await logOAuthAuditEvent(db, {
    workspaceId: workspace.id,
    ownerUserId: params.userId,
    actorUserId: params.userId,
    appId: params.validated.app.appId,
    direction: "inbound",
    eventType: "authorization_code_issued",
    metadata: { scopes: params.validated.scopes },
  });

  const url = new URL(params.validated.redirectUri);
  url.searchParams.set("code", code);
  url.searchParams.set("state", params.validated.state);
  return { redirectUrl: url.toString(), code };
}

export type TokenEndpointResult =
  | {
      ok: true;
      body: {
        access_token: string;
        token_type: "Bearer";
        expires_in: number;
        refresh_token: string;
        scope: string;
        workspace_id: string;
      };
    }
  | { ok: false; status: number; error: string; error_description: string };

export async function exchangeAuthorizationCode(
  params: {
    clientId: string;
    clientSecret?: string | null;
    code: string;
    redirectUri: string;
    codeVerifier: string;
  },
  dbArg?: AdminDb,
): Promise<TokenEndpointResult> {
  const db = dbArg ?? (await getAdminDb());
  const auth = await authenticateClientCredentials(params.clientId, params.clientSecret, db);
  if (!auth.ok) {
    return {
      ok: false,
      status: 401,
      error: "invalid_client",
      error_description: "Client authentication failed.",
    };
  }

  const normalizedRedirect = normalizeExactRedirectUri(params.redirectUri);
  if (!normalizedRedirect || !isRedirectUriAllowed(auth.app, normalizedRedirect)) {
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "Redirect URI mismatch.",
    };
  }

  const codeHash = await sha256Hex(params.code);
  const nowIso = new Date().toISOString();

  // Atomic single-use consumption
  const { data: consumed, error: consumeErr } = await db
    .from("oauth_authorization_codes")
    .update({ consumed_at: nowIso })
    .eq("code_hash", codeHash)
    .is("consumed_at", null)
    .select("*")
    .maybeSingle();
  if (consumeErr) throw consumeErr;

  if (!consumed) {
    // Check if this was a replay of an already-used code -> revoke issued tokens per OAuth 2.1
    const { data: existing } = await db
      .from("oauth_authorization_codes")
      .select("id, workspace_id, owner_user_id, app_id")
      .eq("code_hash", codeHash)
      .maybeSingle();
    if (existing) {
      await db
        .from("oauth_server_tokens")
        .update({ revoked_at: nowIso })
        .eq("source_code_id", existing.id)
        .is("revoked_at", null);
      await logOAuthAuditEvent(db, {
        workspaceId: existing.workspace_id,
        ownerUserId: existing.owner_user_id,
        appId: existing.app_id,
        direction: "inbound",
        eventType: "authorization_code_replay_detected",
      });
    }
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "Authorization code is invalid or already used.",
    };
  }

  if (
    consumed.client_id !== auth.app.serverClientId ||
    consumed.redirect_uri !== normalizedRedirect ||
    Date.parse(consumed.expires_at) <= Date.now()
  ) {
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "Authorization code expired or does not match client.",
    };
  }

  const pkceValid = await verifyPkceS256(params.codeVerifier, consumed.code_challenge);
  if (!pkceValid) {
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "PKCE verification failed.",
    };
  }

  const accessToken = generatePrefixedToken("dft_oat", 32);
  const refreshToken = generatePrefixedToken("dft_ort", 32);
  const accessHash = await sha256Hex(accessToken);
  const refreshHash = await sha256Hex(refreshToken);
  const accessExpiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
  const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();
  const scopes: string[] = Array.isArray(consumed.scopes)
    ? consumed.scopes
    : ["integration.connect"];

  const { data: connection, error: connErr } = await db
    .from("oauth_connections")
    .upsert(
      {
        workspace_id: consumed.workspace_id,
        owner_user_id: consumed.owner_user_id,
        app_id: auth.app.appId,
        direction: "inbound",
        status: "connected",
        scopes,
        token_expires_at: accessExpiresAt,
        connected_at: nowIso,
        last_refreshed_at: nowIso,
        revoked_at: null,
      },
      { onConflict: "workspace_id,app_id,direction" },
    )
    .select("id")
    .single();
  if (connErr) throw connErr;

  const { error: tokenErr } = await db.from("oauth_server_tokens").insert({
    connection_id: connection.id,
    workspace_id: consumed.workspace_id,
    owner_user_id: consumed.owner_user_id,
    app_id: auth.app.appId,
    client_id: auth.app.serverClientId,
    source_code_id: consumed.id,
    access_token_hash: accessHash,
    refresh_token_hash: refreshHash,
    scopes,
    access_expires_at: accessExpiresAt,
    refresh_expires_at: refreshExpiresAt,
  });
  if (tokenErr) throw tokenErr;

  await logOAuthAuditEvent(db, {
    workspaceId: consumed.workspace_id,
    ownerUserId: consumed.owner_user_id,
    actorUserId: consumed.owner_user_id,
    appId: auth.app.appId,
    direction: "inbound",
    eventType: "tokens_issued",
    metadata: { scopes },
  });

  return {
    ok: true,
    body: {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: scopes.join(" "),
      workspace_id: consumed.workspace_id,
    },
  };
}

export async function refreshServerToken(
  params: {
    clientId: string;
    clientSecret?: string | null;
    refreshToken: string;
  },
  dbArg?: AdminDb,
): Promise<TokenEndpointResult> {
  const db = dbArg ?? (await getAdminDb());
  const auth = await authenticateClientCredentials(params.clientId, params.clientSecret, db);
  if (!auth.ok) {
    return {
      ok: false,
      status: 401,
      error: "invalid_client",
      error_description: "Client authentication failed.",
    };
  }

  const refreshHash = await sha256Hex(params.refreshToken);
  const nowIso = new Date().toISOString();

  const { data: rotated, error: rotErr } = await db
    .from("oauth_server_tokens")
    .update({ rotated_at: nowIso })
    .eq("refresh_token_hash", refreshHash)
    .eq("client_id", auth.app.serverClientId)
    .is("rotated_at", null)
    .is("revoked_at", null)
    .select("*")
    .maybeSingle();
  if (rotErr) throw rotErr;

  if (!rotated) {
    // Detect refresh token reuse -> revoke entire token family
    const { data: reused } = await db
      .from("oauth_server_tokens")
      .select("token_family_id, connection_id, workspace_id, owner_user_id, app_id")
      .eq("refresh_token_hash", refreshHash)
      .eq("client_id", auth.app.serverClientId)
      .maybeSingle();
    if (reused) {
      await db
        .from("oauth_server_tokens")
        .update({ revoked_at: nowIso })
        .eq("token_family_id", reused.token_family_id)
        .is("revoked_at", null);
      await db
        .from("oauth_connections")
        .update({ status: "disconnected", revoked_at: nowIso })
        .eq("id", reused.connection_id);
      await logOAuthAuditEvent(db, {
        workspaceId: reused.workspace_id,
        ownerUserId: reused.owner_user_id,
        appId: reused.app_id,
        direction: "inbound",
        eventType: "refresh_token_replay_revoked_family",
      });
    }
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "Refresh token is invalid, expired, or revoked.",
    };
  }

  if (Date.parse(rotated.refresh_expires_at) <= Date.now()) {
    await db.from("oauth_server_tokens").update({ revoked_at: nowIso }).eq("id", rotated.id);
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "Refresh token has expired.",
    };
  }

  const { data: conn } = await db
    .from("oauth_connections")
    .select("id, status")
    .eq("id", rotated.connection_id)
    .maybeSingle();
  if (!conn || conn.status !== "connected") {
    await db.from("oauth_server_tokens").update({ revoked_at: nowIso }).eq("id", rotated.id);
    return {
      ok: false,
      status: 400,
      error: "invalid_grant",
      error_description: "Connection has been disconnected.",
    };
  }

  const newAccess = generatePrefixedToken("dft_oat", 32);
  const newRefresh = generatePrefixedToken("dft_ort", 32);
  const accessExpiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
  const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();
  const scopes: string[] = Array.isArray(rotated.scopes) ? rotated.scopes : ["integration.connect"];

  const { error: insertErr } = await db.from("oauth_server_tokens").insert({
    connection_id: rotated.connection_id,
    workspace_id: rotated.workspace_id,
    owner_user_id: rotated.owner_user_id,
    app_id: rotated.app_id,
    client_id: rotated.client_id,
    token_family_id: rotated.token_family_id,
    source_code_id: rotated.source_code_id,
    access_token_hash: await sha256Hex(newAccess),
    refresh_token_hash: await sha256Hex(newRefresh),
    scopes,
    access_expires_at: accessExpiresAt,
    refresh_expires_at: refreshExpiresAt,
  });
  if (insertErr) throw insertErr;

  await db
    .from("oauth_connections")
    .update({ token_expires_at: accessExpiresAt, last_refreshed_at: nowIso })
    .eq("id", rotated.connection_id);

  await logOAuthAuditEvent(db, {
    workspaceId: rotated.workspace_id,
    ownerUserId: rotated.owner_user_id,
    appId: rotated.app_id,
    direction: "inbound",
    eventType: "tokens_refreshed",
  });

  return {
    ok: true,
    body: {
      access_token: newAccess,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: newRefresh,
      scope: scopes.join(" "),
      workspace_id: rotated.workspace_id,
    },
  };
}

export async function revokeServerToken(
  params: {
    clientId: string;
    clientSecret?: string | null;
    token: string;
  },
  dbArg?: AdminDb,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const db = dbArg ?? (await getAdminDb());
  const auth = await authenticateClientCredentials(params.clientId, params.clientSecret, db);
  if (!auth.ok) return { ok: false, status: 401, error: "invalid_client" };

  const tokenHash = await sha256Hex(params.token);
  const nowIso = new Date().toISOString();

  const { data: matched } = await db
    .from("oauth_server_tokens")
    .select("id, token_family_id, connection_id, workspace_id, owner_user_id, app_id")
    .eq("client_id", auth.app.serverClientId)
    .or(`access_token_hash.eq.${tokenHash},refresh_token_hash.eq.${tokenHash}`)
    .maybeSingle();

  if (matched) {
    await db
      .from("oauth_server_tokens")
      .update({ revoked_at: nowIso })
      .eq("token_family_id", matched.token_family_id)
      .is("revoked_at", null);
    await db
      .from("oauth_connections")
      .update({ status: "disconnected", revoked_at: nowIso })
      .eq("id", matched.connection_id);
    await logOAuthAuditEvent(db, {
      workspaceId: matched.workspace_id,
      ownerUserId: matched.owner_user_id,
      appId: matched.app_id,
      direction: "inbound",
      eventType: "tokens_revoked",
    });
  }

  // Per RFC 7009 §2.2, return 200 even if token was already invalid/unknown
  return { ok: true };
}

export async function verifyOAuthAccessToken(
  accessToken: string,
  dbArg?: AdminDb,
): Promise<
  | {
      active: true;
      workspaceId: string;
      ownerUserId: string;
      appId: string;
      clientId: string;
      scopes: string[];
      exp: number;
    }
  | { active: false }
> {
  const trimmed = accessToken.trim();
  if (!trimmed) return { active: false };
  const db = dbArg ?? (await getAdminDb());
  const hash = await sha256Hex(trimmed);
  const { data: row } = await db
    .from("oauth_server_tokens")
    .select(
      "id, connection_id, workspace_id, owner_user_id, app_id, client_id, scopes, access_expires_at, rotated_at, revoked_at",
    )
    .eq("access_token_hash", hash)
    .maybeSingle();

  if (!row || row.revoked_at || row.rotated_at) return { active: false };
  const registration = (await resolveOAuthServerClient(row.client_id, db)).app;
  if (!registration) return { active: false };
  const tokenScopes: string[] = Array.isArray(row.scopes) ? row.scopes : [];
  if (tokenScopes.some((scope) => !registration.allowedScopes.includes(scope as OAuthScope))) {
    return { active: false };
  }
  const expMs = Date.parse(row.access_expires_at);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return { active: false };

  const { data: conn } = await db
    .from("oauth_connections")
    .select("status")
    .eq("id", row.connection_id)
    .maybeSingle();
  if (!conn || conn.status !== "connected") return { active: false };

  await db
    .from("oauth_server_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", row.id);

  return {
    active: true,
    workspaceId: row.workspace_id,
    ownerUserId: row.owner_user_id,
    appId: row.app_id,
    clientId: row.client_id,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    exp: Math.floor(expMs / 1000),
  };
}

export async function introspectServerToken(
  params: {
    clientId: string;
    clientSecret?: string | null;
    token: string;
  },
  dbArg?: AdminDb,
): Promise<
  | { ok: false; status: number; error: string }
  | {
      ok: true;
      body: {
        active: boolean;
        scope?: string;
        client_id?: string;
        workspace_id?: string;
        exp?: number;
      };
    }
> {
  const db = dbArg ?? (await getAdminDb());
  const auth = await authenticateClientCredentials(params.clientId, params.clientSecret, db);
  if (!auth.ok) return { ok: false, status: 401, error: "invalid_client" };
  const verified = await verifyOAuthAccessToken(params.token, db);
  if (!verified.active || verified.clientId !== auth.app.serverClientId) {
    return { ok: true, body: { active: false } };
  }
  return {
    ok: true,
    body: {
      active: true,
      scope: verified.scopes.join(" "),
      client_id: verified.clientId,
      workspace_id: verified.workspaceId,
      exp: verified.exp,
    },
  };
}
