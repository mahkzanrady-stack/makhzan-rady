import {
  APPROVED_APPS_PUBLIC,
  APPROVED_APP_IDS,
  OAUTH_SCOPES,
  isKnownOAuthScope,
  type ApprovedAppId,
  type OAuthScope,
} from "./apps";
import { sha256Hex } from "./crypto";
import { getAdminDb, type AdminDb } from "./workspace.server";

export type ApprovedAppServerConfig = {
  appId: string;
  name: string;
  description: string;
  /** Dafter as OAuth Server: credentials & allowed redirect URIs for this external app */
  serverClientId: string;
  serverClientSecret: string | null;
  serverClientSecretHash: string | null;
  isPublicClient: boolean;
  allowedRedirectUris: string[];
  allowedScopes: readonly OAuthScope[];
  /** Dafter as OAuth Client: external app endpoints & Dafter's client credentials */
  clientAuthorizeUrl: string | null;
  clientTokenUrl: string | null;
  clientRevokeUrl: string | null;
  outboundClientId: string;
  outboundClientSecret: string | null;
  defaultOutboundScopes: readonly OAuthScope[];
};

type AppEnvSpec = {
  envPrefix: string;
  defaultServerClientId: string;
  allowedScopes: readonly OAuthScope[];
  defaultOutboundScopes: readonly OAuthScope[];
};

/**
 * Server-side registry of approved applications.
 * Add new partner apps here and in src/lib/oauth/apps.ts.
 */
const APP_ENV_SPECS: Record<ApprovedAppId, AppEnvSpec> = {
  modrator: {
    envPrefix: "MODRATOR",
    defaultServerClientId: "modrator",
    allowedScopes: OAUTH_SCOPES,
    defaultOutboundScopes: ["integration.connect"],
  },
  kassebni: {
    envPrefix: "KASSEBNI",
    defaultServerClientId: "kassebni",
    allowedScopes: OAUTH_SCOPES,
    defaultOutboundScopes: ["integration.connect"],
  },
};

export function normalizeOriginUrl(raw: string | undefined | null): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && !isAllowedLocalhostUrl(url)) return null;
    if (url.username || url.password || url.hash) return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function isAllowedLocalhostUrl(url: URL): boolean {
  const allowLocal =
    process.env["NODE_ENV"] !== "production" ||
    process.env["OAUTH_ALLOW_LOCALHOST_REDIRECTS"] === "true";
  if (!allowLocal) return false;
  const host = url.hostname.toLowerCase();
  return url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1");
}

export function normalizeExactRedirectUri(raw: string | undefined | null): string | null {
  const value = raw ?? "";
  if (!value || value !== value.trim() || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && !isAllowedLocalhostUrl(url)) return null;
    if (url.username || url.password || url.hash) return null;
    // Validate the URL, but preserve the registered string for OAuth's exact comparison.
    return value;
  } catch {
    return null;
  }
}

function parseRedirectUriList(raw: string | undefined, baseUrl: string | null): string[] {
  const uris = new Set<string>();
  if (baseUrl) {
    const unifiedCallback = normalizeExactRedirectUri(`${baseUrl}/oauth/callback`);
    if (unifiedCallback) uris.add(unifiedCallback);
  }
  if (raw) {
    for (const part of raw.split(",")) {
      const normalized = normalizeExactRedirectUri(part.trim());
      if (normalized) uris.add(normalized);
    }
  }
  return [...uris];
}

export function getApprovedAppConfig(
  appId: ApprovedAppId,
): ApprovedAppServerConfig & { appId: ApprovedAppId } {
  const spec = APP_ENV_SPECS[appId];
  const pub = APPROVED_APPS_PUBLIC[appId];
  const prefix = spec.envPrefix;

  const baseUrl = normalizeOriginUrl(process.env[`OAUTH_${prefix}_BASE_URL`]);
  const clientAuthorizeUrl =
    normalizeExactRedirectUri(process.env[`OAUTH_${prefix}_AUTHORIZE_URL`]) ??
    (baseUrl ? `${baseUrl}/oauth/authorize` : null);
  const clientTokenUrl =
    normalizeExactRedirectUri(process.env[`OAUTH_${prefix}_TOKEN_URL`]) ??
    (baseUrl ? `${baseUrl}/api/public/oauth/token` : null);
  const clientRevokeUrl =
    normalizeExactRedirectUri(process.env[`OAUTH_${prefix}_REVOKE_URL`]) ??
    (baseUrl ? `${baseUrl}/api/public/oauth/revoke` : null);

  const serverClientId =
    process.env[`OAUTH_APP_${prefix}_CLIENT_ID`]?.trim() || spec.defaultServerClientId;
  const serverClientSecret = process.env[`OAUTH_APP_${prefix}_CLIENT_SECRET`]?.trim() || null;
  const allowedRedirectUris = parseRedirectUriList(
    process.env[`OAUTH_APP_${prefix}_REDIRECT_URIS`],
    baseUrl,
  );

  const outboundClientId = process.env[`OAUTH_${prefix}_CLIENT_ID`]?.trim() || "dafter";
  const outboundClientSecret = process.env[`OAUTH_${prefix}_CLIENT_SECRET`]?.trim() || null;

  return {
    appId,
    name: pub.name,
    description: pub.description,
    serverClientId,
    serverClientSecret,
    serverClientSecretHash: null,
    isPublicClient: !serverClientSecret,
    allowedRedirectUris,
    allowedScopes: spec.allowedScopes,
    clientAuthorizeUrl,
    clientTokenUrl,
    clientRevokeUrl,
    outboundClientId,
    outboundClientSecret,
    defaultOutboundScopes: spec.defaultOutboundScopes,
  };
}

export function listApprovedAppConfigs(): ApprovedAppServerConfig[] {
  return APPROVED_APP_IDS.map((appId) => getApprovedAppConfig(appId));
}

export function findApprovedAppByServerClientId(clientId: string): ApprovedAppServerConfig | null {
  const trimmed = clientId.trim();
  if (!trimmed) return null;
  for (const appId of APPROVED_APP_IDS) {
    const config = getApprovedAppConfig(appId);
    if (config.serverClientId === trimmed) return config;
  }
  return null;
}

/** Resolve database-managed clients first, while retaining the legacy env registry. */
export async function resolveOAuthServerClient(
  clientId: string,
  dbArg?: AdminDb,
): Promise<{ app: ApprovedAppServerConfig | null; managed: boolean }> {
  const trimmed = clientId.trim();
  if (!trimmed) return { app: null, managed: false };
  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db
    .from("oauth_server_clients")
    .select(
      "app_id, name, description, client_id, secret_hash, redirect_uris, allowed_scopes, is_active, is_public",
    )
    .eq("client_id", trimmed)
    .maybeSingle();
  if (error) throw error;
  if (data) {
    if (!data.is_active) return { app: null, managed: true };
    const allowedScopes = (Array.isArray(data.allowed_scopes) ? data.allowed_scopes : []).filter(
      (scope: unknown): scope is OAuthScope =>
        typeof scope === "string" && isKnownOAuthScope(scope),
    );
    return {
      managed: true,
      app: {
        appId: data.app_id,
        name: data.name,
        description: data.description ?? "",
        serverClientId: data.client_id,
        serverClientSecret: null,
        serverClientSecretHash: data.secret_hash ?? null,
        isPublicClient: Boolean(data.is_public),
        allowedRedirectUris: Array.isArray(data.redirect_uris) ? data.redirect_uris : [],
        allowedScopes,
        clientAuthorizeUrl: null,
        clientTokenUrl: null,
        clientRevokeUrl: null,
        outboundClientId: "",
        outboundClientSecret: null,
        defaultOutboundScopes: [],
      },
    };
  }
  return { app: findApprovedAppByServerClientId(trimmed), managed: false };
}

export async function verifyOAuthClientSecret(
  config: ApprovedAppServerConfig,
  clientSecret: string | null | undefined,
): Promise<boolean> {
  if (config.serverClientSecretHash) {
    if (!clientSecret) return false;
    return constantTimeStringEqual(await sha256Hex(clientSecret), config.serverClientSecretHash);
  }
  if (config.serverClientSecret) {
    return Boolean(
      clientSecret && constantTimeStringEqual(clientSecret, config.serverClientSecret),
    );
  }
  return !clientSecret;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const maxLength = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < maxLength; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function isRedirectUriAllowed(
  config: ApprovedAppServerConfig,
  redirectUri: string,
): boolean {
  const normalized = normalizeExactRedirectUri(redirectUri);
  if (!normalized) return false;
  return config.allowedRedirectUris.includes(normalized);
}

export function validateRequestedScopes(
  config: ApprovedAppServerConfig,
  rawScope: string | null | undefined,
): { ok: true; scopes: OAuthScope[] } | { ok: false; error: string } {
  const trimmed = rawScope?.trim() ?? "";
  if (!trimmed) {
    return config.allowedScopes.includes("integration.connect")
      ? { ok: true, scopes: ["integration.connect"] }
      : { ok: false, error: "invalid_scope" };
  }
  const parts = [...new Set(trimmed.split(/\s+/).filter(Boolean))];
  if (parts.length === 0 || parts.length > 20) {
    return { ok: false, error: "invalid_scope" };
  }
  const allowedSet = new Set<string>(config.allowedScopes);
  for (const part of parts) {
    if (!isKnownOAuthScope(part) || !allowedSet.has(part)) {
      return { ok: false, error: "invalid_scope" };
    }
  }
  return { ok: true, scopes: parts as OAuthScope[] };
}

function validateOAuthEncryptionKey(key: string): string {
  if (key.trim().length < 32) throw new Error("invalid_oauth_encryption_key");
  return key;
}

export async function resolveOAuthEncryptionKey(dbArg?: AdminDb): Promise<string> {
  const environmentValue = process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  if (environmentValue !== undefined && environmentValue.trim() !== "") {
    // A configured but invalid primary key must fail closed, never silently switch keys.
    return validateOAuthEncryptionKey(environmentValue);
  }

  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db.rpc("get_oauth_encryption_key");
  if (error || typeof data !== "string") throw new Error("oauth_encryption_key_unavailable");
  try {
    return validateOAuthEncryptionKey(data);
  } catch {
    throw new Error("oauth_encryption_key_unavailable");
  }
}

export type OAuthEncryptionKeyStatus = {
  ready: boolean;
  source: "environment" | "vault" | "missing" | "invalid-environment";
};

export async function getOAuthEncryptionKeyStatus(
  dbArg?: AdminDb,
): Promise<OAuthEncryptionKeyStatus> {
  const environmentValue = process.env["OAUTH_TOKEN_ENCRYPTION_KEY"];
  if (environmentValue !== undefined && environmentValue.trim() !== "") {
    const valid = environmentValue.trim().length >= 32;
    return { ready: valid, source: valid ? "environment" : "invalid-environment" };
  }

  try {
    const db = dbArg ?? (await getAdminDb());
    const { data, error } = await db.rpc("oauth_encryption_key_vault_ready");
    if (!error && data === true) return { ready: true, source: "vault" };
  } catch {
    // Do not expose database details or key material to the caller.
  }
  return { ready: false, source: "missing" };
}
