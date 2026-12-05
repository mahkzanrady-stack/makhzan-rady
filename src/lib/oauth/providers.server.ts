import { decryptOAuthSecret, encryptOAuthSecret } from "./crypto";
import { getOAuthEncryptionKeyStatus, resolveOAuthEncryptionKey } from "./registry.server";
import { getAdminDb, type AdminDb } from "./workspace.server";
import { validateWebhookUrl } from "@/lib/webhook-security";

export type TokenEndpointAuthMethod = "client_secret_basic" | "client_secret_post" | "none";
export type OAuthPkceMethod = "S256" | "none";
export type OAuthProviderStatus = "draft" | "ready" | "active" | "disabled";

export type OAuthClientProviderInput = {
  id?: string;
  name: string;
  description: string;
  logoUrl?: string | null;
  issuerUrl?: string | null;
  discoveryUrl?: string | null;
  authorizationUrl?: string | null;
  tokenUrl?: string | null;
  revocationUrl?: string | null;
  clientId: string;
  clientSecret?: string;
  scopes: string[];
  tokenEndpointAuthMethod: TokenEndpointAuthMethod;
  pkceMethod: OAuthPkceMethod;
};

export type OAuthClientProviderSummary = {
  id: string;
  appId: string;
  name: string;
  description: string;
  logoUrl: string | null;
  issuerUrl: string | null;
  discoveryUrl: string | null;
  authorizationUrl: string | null;
  tokenUrl: string | null;
  revocationUrl: string | null;
  clientId: string;
  scopes: string[];
  tokenEndpointAuthMethod: TokenEndpointAuthMethod;
  pkceMethod: OAuthPkceMethod;
  status: OAuthProviderStatus;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  hasClientSecret: boolean;
};

export type OutboundOAuthProviderConfig = OAuthClientProviderSummary & {
  clientSecret: string | null;
  grantTypes: string[];
};

type ProviderRow = Record<string, unknown> & {
  id: string;
  app_id: string;
  name: string;
  description: string;
  logo_url: string | null;
  issuer_url: string | null;
  discovery_url: string | null;
  authorization_url: string | null;
  token_url: string | null;
  revocation_url: string | null;
  client_id: string;
  client_secret_ciphertext: string | null;
  token_endpoint_auth_method: TokenEndpointAuthMethod;
  pkce_method: OAuthPkceMethod;
  scopes: string[];
  status: OAuthProviderStatus;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_test_error: string | null;
};

function summary(row: ProviderRow): OAuthClientProviderSummary {
  return {
    id: row.id,
    appId: row.app_id,
    name: row.name,
    description: row.description,
    logoUrl: row.logo_url,
    issuerUrl: row.issuer_url,
    discoveryUrl: row.discovery_url,
    authorizationUrl: row.authorization_url,
    tokenUrl: row.token_url,
    revocationUrl: row.revocation_url,
    clientId: row.client_id,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    tokenEndpointAuthMethod: row.token_endpoint_auth_method,
    pkceMethod: row.pkce_method,
    status: row.status,
    lastTestedAt: row.last_tested_at,
    lastTestOk: row.last_test_ok,
    lastTestError: row.last_test_error,
    hasClientSecret: Boolean(row.client_secret_ciphertext),
  };
}

const SELECT_FIELDS =
  "id, app_id, name, description, logo_url, issuer_url, discovery_url, authorization_url, token_url, revocation_url, client_id, client_secret_ciphertext, token_endpoint_auth_method, pkce_method, scopes, status, last_tested_at, last_test_ok, last_test_error";

function safeText(value: string, max: number, code: string, allowEmpty = false): string {
  if (typeof value !== "string") throw new Error(code);
  const normalized = value.trim();
  if ((!allowEmpty && normalized.length === 0) || normalized.length > max) throw new Error(code);
  return normalized;
}

function safeHttpsUrl(raw: string | null | undefined, code: string): string | null {
  const value = raw?.trim() ?? "";
  if (!value) return null;
  if (value.length > 2048) throw new Error(code);
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      !url.hostname ||
      url.hostname === "localhost" ||
      url.hostname.endsWith(".localhost") ||
      url.hostname.endsWith(".local") ||
      url.hostname.endsWith(".internal") ||
      url.hostname.endsWith(".test")
    )
      throw new Error(code);
    return url.toString();
  } catch {
    throw new Error(code);
  }
}

function cleanInput(input: OAuthClientProviderInput) {
  const scopes = [
    ...new Set(input.scopes.map((scope) => safeText(scope, 160, "oauth_provider_scope_invalid"))),
  ];
  if (!scopes.length || scopes.length > 100) throw new Error("oauth_provider_scope_invalid");
  if (
    input.tokenEndpointAuthMethod !== "none" &&
    input.tokenEndpointAuthMethod !== "client_secret_basic" &&
    input.tokenEndpointAuthMethod !== "client_secret_post"
  ) {
    throw new Error("oauth_provider_auth_method_invalid");
  }
  if (input.pkceMethod !== "S256" && input.pkceMethod !== "none")
    throw new Error("oauth_provider_pkce_method_invalid");
  return {
    name: safeText(input.name, 100, "oauth_provider_name_invalid"),
    description: safeText(input.description ?? "", 500, "oauth_provider_description_invalid", true),
    logo_url: safeHttpsUrl(input.logoUrl, "oauth_provider_logo_url_invalid"),
    issuer_url: safeHttpsUrl(input.issuerUrl, "oauth_provider_issuer_url_invalid"),
    discovery_url: safeHttpsUrl(input.discoveryUrl, "oauth_provider_discovery_url_invalid"),
    authorization_url: safeHttpsUrl(
      input.authorizationUrl,
      "oauth_provider_authorization_url_invalid",
    ),
    token_url: safeHttpsUrl(input.tokenUrl, "oauth_provider_token_url_invalid"),
    revocation_url: safeHttpsUrl(input.revocationUrl, "oauth_provider_revocation_url_invalid"),
    client_id: safeText(input.clientId, 512, "oauth_provider_client_id_invalid"),
    scopes,
    token_endpoint_auth_method: input.tokenEndpointAuthMethod,
    pkce_method: input.pkceMethod,
  };
}

async function getRowById(id: string, db: AdminDb): Promise<ProviderRow> {
  const { data, error } = await db
    .from("oauth_client_providers")
    .select(SELECT_FIELDS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("oauth_provider_not_found");
  return data as ProviderRow;
}

export async function listOAuthClientProvidersAdmin(
  dbArg?: AdminDb,
): Promise<OAuthClientProviderSummary[]> {
  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db
    .from("oauth_client_providers")
    .select(SELECT_FIELDS)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row: ProviderRow) => summary(row));
}

export async function listActiveOAuthClientProviders(
  dbArg?: AdminDb,
): Promise<OAuthClientProviderSummary[]> {
  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db
    .from("oauth_client_providers")
    .select(SELECT_FIELDS)
    .eq("status", "active")
    .order("name");
  if (error) throw error;
  return (data ?? []).map((row: ProviderRow) => summary(row));
}

export async function createOAuthClientProvider(
  adminUserId: string,
  input: OAuthClientProviderInput,
  dbArg?: AdminDb,
): Promise<OAuthClientProviderSummary> {
  const db = dbArg ?? (await getAdminDb());
  const clean = cleanInput(input);
  const clientSecret =
    input.tokenEndpointAuthMethod === "none"
      ? null
      : safeText(input.clientSecret ?? "", 2000, "oauth_provider_client_secret_required");
  const status = await getOAuthEncryptionKeyStatus(db);
  if (clientSecret && !status.ready) throw new Error("oauth_encryption_key_unavailable");
  const ciphertext = clientSecret
    ? await encryptOAuthSecret(clientSecret, await resolveOAuthEncryptionKey(db))
    : null;
  const id = crypto.randomUUID();
  const appId = `oauthp_${id.replaceAll("-", "")}`;
  const { data, error } = await db
    .from("oauth_client_providers")
    .insert({
      app_id: appId,
      ...clean,
      client_secret_ciphertext: ciphertext,
      status: "draft",
      last_tested_at: null,
      last_test_ok: null,
      last_test_error: null,
      created_by: adminUserId,
      updated_by: adminUserId,
    })
    .select(SELECT_FIELDS)
    .single();
  if (error) throw error;
  return summary(data as ProviderRow);
}

export async function updateOAuthClientProvider(
  adminUserId: string,
  input: OAuthClientProviderInput & { id: string },
  dbArg?: AdminDb,
): Promise<OAuthClientProviderSummary> {
  const db = dbArg ?? (await getAdminDb());
  const existing = await getRowById(input.id, db);
  const clean = cleanInput(input);
  let ciphertext = existing.client_secret_ciphertext;
  if (input.tokenEndpointAuthMethod === "none") {
    ciphertext = null;
  } else if (input.clientSecret?.length) {
    const status = await getOAuthEncryptionKeyStatus(db);
    if (!status.ready) throw new Error("oauth_encryption_key_unavailable");
    ciphertext = await encryptOAuthSecret(
      safeText(input.clientSecret, 2000, "oauth_provider_client_secret_invalid"),
      await resolveOAuthEncryptionKey(db),
    );
  }
  if (input.tokenEndpointAuthMethod !== "none" && !ciphertext)
    throw new Error("oauth_provider_client_secret_required");
  const { data, error } = await db
    .from("oauth_client_providers")
    .update({
      ...clean,
      client_secret_ciphertext: ciphertext,
      status: "draft",
      last_tested_at: null,
      last_test_ok: null,
      last_test_error: null,
      updated_by: adminUserId,
    })
    .eq("id", input.id)
    .select(SELECT_FIELDS)
    .single();
  if (error) throw error;
  return summary(data as ProviderRow);
}

export async function getOutboundOAuthProviderConfig(
  appId: string,
  dbArg?: AdminDb,
  allowInactive = false,
): Promise<OutboundOAuthProviderConfig | null> {
  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db
    .from("oauth_client_providers")
    .select(SELECT_FIELDS)
    .eq("app_id", appId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as ProviderRow;
  if (!allowInactive && row.status !== "active") return null;
  const clientSecret = row.client_secret_ciphertext
    ? await decryptOAuthSecret(row.client_secret_ciphertext, await resolveOAuthEncryptionKey(db))
    : null;
  return { ...summary(row), clientSecret, grantTypes: ["authorization_code", "refresh_token"] };
}

export async function discoverOAuthClientProvider(
  id: string,
  dbArg?: AdminDb,
): Promise<OAuthClientProviderSummary> {
  const db = dbArg ?? (await getAdminDb());
  const row = await getRowById(id, db);
  if (!row.discovery_url) throw new Error("oauth_provider_discovery_url_missing");
  const discoveryUrl = await validateWebhookUrl(row.discovery_url);
  const response = await fetch(discoveryUrl, {
    headers: { accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok || response.status >= 300) throw new Error("oauth_provider_discovery_failed");
  const metadata = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!metadata) throw new Error("oauth_provider_discovery_invalid");
  const issuerValue = metadata["issuer"];
  const authorizationValue = metadata["authorization_endpoint"];
  const tokenValue = metadata["token_endpoint"];
  const revocationValue = metadata["revocation_endpoint"];
  const issuer =
    typeof issuerValue === "string" ? await validateWebhookUrl(issuerValue) : row.issuer_url;
  if (
    row.issuer_url &&
    typeof issuerValue === "string" &&
    row.issuer_url.replace(/\/$/, "") !== issuerValue.replace(/\/$/, "")
  ) {
    throw new Error("oauth_provider_issuer_mismatch");
  }
  const authorizationUrl =
    typeof authorizationValue === "string"
      ? await validateWebhookUrl(authorizationValue)
      : row.authorization_url;
  const tokenUrl =
    typeof tokenValue === "string" ? await validateWebhookUrl(tokenValue) : row.token_url;
  const revocationUrl =
    typeof revocationValue === "string"
      ? await validateWebhookUrl(revocationValue)
      : row.revocation_url;
  if (!authorizationUrl || !tokenUrl) throw new Error("oauth_provider_discovery_incomplete");
  const { data, error } = await db
    .from("oauth_client_providers")
    .update({
      issuer_url: issuer,
      authorization_url: authorizationUrl,
      token_url: tokenUrl,
      revocation_url: revocationUrl,
      status: "draft",
      last_tested_at: null,
      last_test_ok: null,
      last_test_error: null,
    })
    .eq("id", id)
    .select(SELECT_FIELDS)
    .single();
  if (error) throw error;
  return summary(data as ProviderRow);
}

export async function setOAuthClientProviderStatus(
  id: string,
  status: "active" | "disabled",
  dbArg?: AdminDb,
): Promise<OAuthClientProviderSummary> {
  const db = dbArg ?? (await getAdminDb());
  const row = await getRowById(id, db);
  if (status === "active" && !row.last_test_ok) throw new Error("oauth_provider_test_required");
  const { data, error } = await db
    .from("oauth_client_providers")
    .update({ status })
    .eq("id", id)
    .select(SELECT_FIELDS)
    .single();
  if (error) throw error;
  return summary(data as ProviderRow);
}

export async function deleteOAuthClientProvider(id: string, dbArg?: AdminDb): Promise<void> {
  const db = dbArg ?? (await getAdminDb());
  const { data: provider, error: findError } = await db
    .from("oauth_client_providers")
    .select("app_id")
    .eq("id", id)
    .maybeSingle();
  if (findError) throw findError;
  if (!provider) throw new Error("oauth_provider_not_found");
  const { data: connections, error: connectionError } = await db
    .from("oauth_connections")
    .select("id")
    .eq("app_id", provider.app_id)
    .eq("direction", "outbound")
    .limit(1);
  if (connectionError) throw connectionError;
  if (connections?.length) throw new Error("oauth_provider_has_connections_disable_instead");
  const { error } = await db.from("oauth_client_providers").delete().eq("id", id);
  if (error) throw error;
}

export async function recordOAuthProviderTestResult(
  appId: string,
  ok: boolean,
  errorCode: string | null,
  dbArg?: AdminDb,
): Promise<void> {
  const db = dbArg ?? (await getAdminDb());
  const safeCode = errorCode && /^[a-z0-9_]{1,64}$/.test(errorCode) ? errorCode : null;
  await db
    .from("oauth_client_providers")
    .update({
      status: ok ? "ready" : "draft",
      last_tested_at: new Date().toISOString(),
      last_test_ok: ok,
      last_test_error: safeCode,
    })
    .eq("app_id", appId);
}
