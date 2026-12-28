import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptSecret, encryptSecret, pkceChallenge, randomToken } from "./crypto.server";
import { getDafterBaseUrl } from "./provider.server";
import { optionalOAuthVaultSecret, requiredOAuthVaultSecret } from "./vault.server";

export type ExternalOAuthProvider = "modrator" | "kassebni";

type ExternalConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  revokeUrl: string;
};

type TokenResponse = {
  access_token?: unknown;
  refresh_token?: unknown;
  token_type?: unknown;
  expires_in?: unknown;
  refresh_expires_in?: unknown;
  scope?: unknown;
};

export const KASSEBNI_SCOPES = [
  "user:profile",
  "delivery_catalog:read",
  "orders:read",
  "orders:write",
  "inventory:read",
  "inventory:write",
  "merchants:write",
  "balances:write",
  "commissions:write",
] as const;

function requestedScopes(provider: ExternalOAuthProvider): string[] {
  return provider === "kassebni" ? [...KASSEBNI_SCOPES] : ["user:profile"];
}

function grantedScopes(provider: ExternalOAuthProvider, tokenScope: unknown): string[] {
  const requested = requestedScopes(provider);
  if (provider !== "kassebni") return requested;
  if (typeof tokenScope !== "string" || tokenScope.trim() === "") return requested;
  const returned = new Set(tokenScope.split(/\s+/).filter(Boolean));
  if (requested.some((scope) => !returned.has(scope))) {
    throw new Error("kassebni_oauth_scopes_incomplete");
  }
  return requested;
}

function providerPrefix(provider: ExternalOAuthProvider): string {
  return provider.toUpperCase();
}

async function externalConfig(
  provider: ExternalOAuthProvider,
  request?: Request,
): Promise<ExternalConfig> {
  const prefix = providerPrefix(provider);
  const required = (name: string) => requiredOAuthVaultSecret(name);
  const optional = (name: string) => optionalOAuthVaultSecret(name);

  const clientId = await required(`${prefix}_CLIENT_ID`);
  const clientSecret = await required(`${prefix}_CLIENT_SECRET`);
  const configuredOrigin = (await optional(`${prefix}_APP_ORIGIN`)) ?? "";
  if (!configuredOrigin) throw new Error(`${provider}_app_origin_not_configured`);
  const origin = new URL(configuredOrigin).origin;

  const configuredDafterUrl = await optional("DAFTER_APP_URL");
  let dafterOrigin: string | null = request ? await getDafterBaseUrl(request) : null;
  if (!request && configuredDafterUrl) {
    const appUrl = new URL(configuredDafterUrl);
    const isLoopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(appUrl.hostname);
    if (
      appUrl.pathname !== "/" ||
      appUrl.search ||
      appUrl.hash ||
      appUrl.username ||
      appUrl.password ||
      (appUrl.protocol !== "https:" && !(isLoopback && appUrl.protocol === "http:"))
    ) {
      throw new Error("dafter_app_url_invalid");
    }
    dafterOrigin = appUrl.origin;
  }

  const derivedPaths = {
    authorize: "/oauth/authorize",
    token: "/api/public/oauth/token",
    userinfo: "/api/public/oauth/userinfo",
    revoke: "/api/public/oauth/revoke",
  } as const;

  const endpoint = async (kind: keyof typeof derivedPaths): Promise<string> => {
    const name = `${prefix}_${kind.toUpperCase()}_URL`;
    const configured = await optional(name);
    if (configured) {
      const url = new URL(configured);
      if (url.origin !== origin || url.protocol !== "https:")
        throw new Error(`${provider}_oauth_endpoint_invalid`);
      return url.toString();
    }
    return new URL(derivedPaths[kind], origin).toString();
  };

  const defaultCallback = dafterOrigin
    ? new URL("/oauth/callback", dafterOrigin).toString()
    : `http://localhost:${process.env["PORT"]?.trim() || "5173"}/oauth/callback`;
  const redirectUri =
    (await optional(`DAFTER_${prefix}_REDIRECT_URI`)) || defaultCallback;
  const callback = new URL(redirectUri);
  const callbackIsLoopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(callback.hostname);
  if (
    callback.pathname !== "/oauth/callback" ||
    callback.search ||
    callback.hash ||
    callback.username ||
    callback.password ||
    (callback.protocol !== "https:" && !(callbackIsLoopback && callback.protocol === "http:")) ||
    (dafterOrigin ? callback.origin !== dafterOrigin : request !== undefined && !callbackIsLoopback)
  ) {
    throw new Error(`${provider}_redirect_uri_invalid`);
  }

  return {
    clientId,
    clientSecret,
    redirectUri,
    authorizeUrl: await endpoint("authorize"),
    tokenUrl: await endpoint("token"),
    userinfoUrl: await endpoint("userinfo"),
    revokeUrl: await endpoint("revoke"),
  };
}

function basicAuth(clientId: string, clientSecret: string): string {
  const encode = (value: string) => new URLSearchParams([["value", value]]).toString().slice(6);
  return `Basic ${btoa(`${encode(clientId)}:${encode(clientSecret)}`)}`;
}

async function postToken(
  provider: ExternalOAuthProvider,
  config: ExternalConfig,
  params: Record<string, string>,
): Promise<TokenResponse> {
  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: {
      authorization: basicAuth(config.clientId, config.clientSecret),
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`${provider}_token_exchange_failed`);
  const data: unknown = await response.json();
  if (!data || typeof data !== "object") throw new Error(`${provider}_token_response_invalid`);
  return data as TokenResponse;
}

function tokenString(provider: ExternalOAuthProvider, value: unknown): string {
  if (typeof value !== "string" || value.length < 16 || value.length > 8192)
    throw new Error(`${provider}_token_response_invalid`);
  return value;
}

function numberOrDefault(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(value, 365 * 24 * 60 * 60)
    : fallback;
}

async function fetchProfile(
  provider: ExternalOAuthProvider,
  config: ExternalConfig,
  accessToken: string,
) {
  const response = await fetch(config.userinfoUrl, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`${provider}_userinfo_failed`);
  const profile: unknown = await response.json();
  if (!profile || typeof profile !== "object") throw new Error(`${provider}_userinfo_invalid`);
  const record = profile as Record<string, unknown>;
  const externalId = record["sub"] ?? record["id"];
  if (typeof externalId !== "string" || externalId.length === 0 || externalId.length > 300) {
    throw new Error(`${provider}_userinfo_missing_subject`);
  }
  const display = record["name"] ?? record["username"] ?? record["email"];
  return { externalId, displayName: typeof display === "string" ? display.slice(0, 200) : null };
}

async function saveConnectionTokens(input: {
  provider: ExternalOAuthProvider;
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn?: number | undefined;
  grantedScopes: string[];
  externalId: string;
  displayName: string | null;
}) {
  const access = await encryptSecret(input.accessToken);
  const refresh = await encryptSecret(input.refreshToken);
  const { data: connection, error: connectionError } = await supabaseAdmin
    .from("oauth_user_connections")
    .upsert(
      {
        user_id: input.userId,
        provider: input.provider,
        external_user_id: input.externalId,
        external_account_name: input.displayName,
        granted_scopes: input.grantedScopes,
        status: "active",
        connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,provider" },
    )
    .select("id")
    .single();
  if (connectionError || !connection) throw new Error("oauth_connection_save_failed");
  const now = Date.now();
  const { error: secretError } = await supabaseAdmin.from("oauth_user_connection_secrets").upsert(
    {
      connection_id: connection.id,
      encrypted_access_token: access.ciphertext,
      access_iv: access.iv,
      access_tag: access.tag,
      encrypted_refresh_token: refresh.ciphertext,
      refresh_iv: refresh.iv,
      refresh_tag: refresh.tag,
      encryption_key_version: access.keyVersion,
      token_type: "Bearer",
      expires_at: new Date(now + input.expiresIn * 1000).toISOString(),
      refresh_expires_at: input.refreshExpiresIn
        ? new Date(now + input.refreshExpiresIn * 1000).toISOString()
        : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "connection_id" },
  );
  if (secretError) throw new Error("oauth_connection_secret_save_failed");
  return { connectionId: connection.id, externalAccountName: input.displayName };
}

export async function beginExternalConnection(
  provider: ExternalOAuthProvider,
  userId: string,
  request: Request,
) {
  const config = await externalConfig(provider, request);
  const state = randomToken(32);
  const verifier = randomToken(48);
  const challenge = await pkceChallenge(verifier);
  const { error } = await supabaseAdmin.from("oauth_client_states").insert({
    state,
    user_id: userId,
    provider,
    code_verifier: verifier,
    redirect_uri: config.redirectUri,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  });
  if (error) throw new Error("oauth_state_save_failed");
  const authorization = new URL(config.authorizeUrl);
  authorization.searchParams.set("response_type", "code");
  authorization.searchParams.set("client_id", config.clientId);
  authorization.searchParams.set("redirect_uri", config.redirectUri);
  authorization.searchParams.set("scope", requestedScopes(provider).join(" "));
  authorization.searchParams.set("state", state);
  authorization.searchParams.set("code_challenge", challenge);
  authorization.searchParams.set("code_challenge_method", "S256");
  return authorization.toString();
}

export async function completeExternalConnectionByState(
  provider: ExternalOAuthProvider,
  userId: string,
  code: string,
  state: string,
  request: Request,
) {
  if (code.length > 2048 || state.length < 40 || state.length > 200)
    throw new Error("oauth_callback_invalid");
  const { data: pending, error } = await supabaseAdmin
    .from("oauth_client_states")
    .select("state,user_id,code_verifier,redirect_uri,expires_at")
    .eq("state", state)
    .eq("user_id", userId)
    .eq("provider", provider)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !pending) throw new Error("oauth_state_invalid");
  const { data: consumed, error: consumeError } = await supabaseAdmin
    .from("oauth_client_states")
    .delete()
    .eq("state", state)
    .eq("user_id", userId)
    .eq("provider", provider)
    .gt("expires_at", new Date().toISOString())
    .select("state")
    .maybeSingle();
  if (consumeError || !consumed) throw new Error("oauth_state_invalid");

  const config = await externalConfig(provider, request);
  if (pending.redirect_uri !== config.redirectUri) throw new Error("oauth_callback_mismatch");
  const token = await postToken(provider, config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: pending.redirect_uri,
    code_verifier: pending.code_verifier,
  });
  const accessToken = tokenString(provider, token.access_token);
  const refreshToken = tokenString(provider, token.refresh_token);
  const profile = await fetchProfile(provider, config, accessToken);
  return saveConnectionTokens({
    provider,
    userId,
    accessToken,
    refreshToken,
    expiresIn: numberOrDefault(token.expires_in, 3600),
    refreshExpiresIn:
      typeof token.refresh_expires_in === "number"
        ? numberOrDefault(token.refresh_expires_in, 0)
        : undefined,
    grantedScopes: grantedScopes(provider, token.scope),
    externalId: profile.externalId,
    displayName: profile.displayName,
  });
}

export async function resolveExternalProviderByState(
  userId: string,
  state: string,
): Promise<ExternalOAuthProvider | null> {
  if (state.length < 40 || state.length > 200) return null;
  const { data, error } = await supabaseAdmin
    .from("oauth_client_states")
    .select("provider")
    .eq("state", state)
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !data) return null;
  return data.provider === "modrator" || data.provider === "kassebni"
    ? data.provider
    : null;
}

export async function refreshExternalConnection(
  provider: ExternalOAuthProvider,
  userId: string,
) {
  const config = await externalConfig(provider);
  const { data: connection, error } = await supabaseAdmin
    .from("oauth_user_connections")
    .select("id,external_user_id,external_account_name,status")
    .eq("user_id", userId)
    .eq("provider", provider)
    .eq("status", "active")
    .maybeSingle();
  if (error || !connection) throw new Error("oauth_connection_not_found");
  const { data: stored, error: secretError } = await supabaseAdmin
    .from("oauth_user_connection_secrets")
    .select(
      "encrypted_refresh_token,refresh_iv,refresh_tag,encrypted_access_token,access_iv,access_tag,encryption_key_version",
    )
    .eq("connection_id", connection.id)
    .maybeSingle();
  if (secretError || !stored) throw new Error("oauth_connection_secret_not_found");
  const refreshToken = await decryptSecret({
    ciphertext: stored.encrypted_refresh_token,
    iv: stored.refresh_iv,
    tag: stored.refresh_tag,
    keyVersion: stored.encryption_key_version,
  });
  const token = await postToken(provider, config, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const accessToken = tokenString(provider, token.access_token);
  const nextRefreshToken =
    typeof token.refresh_token === "string"
      ? tokenString(provider, token.refresh_token)
      : refreshToken;
  const profile = await fetchProfile(provider, config, accessToken);
  if (profile.externalId !== connection.external_user_id)
    throw new Error(`${provider}_account_identity_changed`);
  return saveConnectionTokens({
    provider,
    userId,
    accessToken,
    refreshToken: nextRefreshToken,
    expiresIn: numberOrDefault(token.expires_in, 3600),
    refreshExpiresIn:
      typeof token.refresh_expires_in === "number"
        ? numberOrDefault(token.refresh_expires_in, 0)
        : undefined,
    grantedScopes: grantedScopes(provider, token.scope),
    externalId: profile.externalId,
    displayName: profile.displayName,
  });
}

export async function disconnectExternalConnection(
  provider: ExternalOAuthProvider,
  userId: string,
) {
  const config = await externalConfig(provider);
  const { data: connection, error } = await supabaseAdmin
    .from("oauth_user_connections")
    .select("id")
    .eq("user_id", userId)
    .eq("provider", provider)
    .maybeSingle();
  if (error || !connection) return { disconnected: true };
  const { data: stored, error: secretError } = await supabaseAdmin
    .from("oauth_user_connection_secrets")
    .select(
      "encrypted_access_token,access_iv,access_tag,encrypted_refresh_token,refresh_iv,refresh_tag,encryption_key_version",
    )
    .eq("connection_id", connection.id)
    .maybeSingle();
  if (secretError) throw new Error("oauth_connection_secret_load_failed");
  if (stored) {
    const accessToken = await decryptSecret({
      ciphertext: stored.encrypted_access_token,
      iv: stored.access_iv,
      tag: stored.access_tag,
      keyVersion: stored.encryption_key_version,
    });
    const refreshToken = await decryptSecret({
      ciphertext: stored.encrypted_refresh_token,
      iv: stored.refresh_iv,
      tag: stored.refresh_tag,
      keyVersion: stored.encryption_key_version,
    });
    for (const [token, hint] of [
      [refreshToken, "refresh_token"],
      [accessToken, "access_token"],
    ] as const) {
      const response = await fetch(config.revokeUrl, {
        method: "POST",
        headers: {
          authorization: basicAuth(config.clientId, config.clientSecret),
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({ token, token_type_hint: hint }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error(`${provider}_token_revocation_failed`);
    }
    const { error: deleteError } = await supabaseAdmin
      .from("oauth_user_connection_secrets")
      .delete()
      .eq("connection_id", connection.id);
    if (deleteError) throw new Error("oauth_connection_secret_delete_failed");
  }
  const { error: updateError } = await supabaseAdmin
    .from("oauth_user_connections")
    .update({ status: "disconnected", updated_at: new Date().toISOString() })
    .eq("id", connection.id)
    .eq("user_id", userId);
  if (updateError) throw new Error("oauth_connection_disconnect_failed");
  return { disconnected: true };
}

export async function readMyExternalConnection(
  provider: ExternalOAuthProvider,
  userId: string,
) {
  const { data, error } = await supabaseAdmin
    .from("oauth_user_connections")
    .select("id,provider,external_account_name,granted_scopes,status,connected_at,updated_at")
    .eq("user_id", userId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw new Error("oauth_connection_load_failed");
  if (!data) return null;
  return {
    id: data.id,
    provider: data.provider,
    externalAccountName: data.external_account_name,
    scopes: data.granted_scopes,
    status: data.status,
    connectedAt: data.connected_at,
    updatedAt: data.updated_at,
  };
}
