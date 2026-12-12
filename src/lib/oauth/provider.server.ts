import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { constantTimeEqual, randomToken, sha256Hex, pkceChallenge } from "./crypto.server";
import { optionalOAuthVaultSecret } from "./vault.server";
import { dispatchModratorOutboxBounded } from "@/lib/integrations/modrator-dispatcher.server";

type ServerClient = {
  id: string;
  client_id: string;
  client_secret_hash: string;
  name: string;
  redirect_uris: string[];
  allowed_scopes: string[];
  is_active: boolean;
};

const DEFAULT_SCOPE = "user:profile";
const SUPPORTED_SCOPES = new Set(["user:profile", "delivery_catalog:read", "orders:write"]);
const ACCESS_TOKEN_SECONDS = 3600;

function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const result = new Headers(headers);
  result.set("content-type", "application/json; charset=utf-8");
  result.set("cache-control", "no-store");
  result.set("pragma", "no-cache");
  return new Response(JSON.stringify(data), { status, headers: result });
}

export function oauthError(error: string, status: number, description?: string): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  if (status === 401) headers.set("www-authenticate", 'Basic realm="oauth"');
  return json(
    { error, ...(description ? { error_description: description } : {}) },
    status,
    headers,
  );
}

async function readOAuthForm(request: Request): Promise<URLSearchParams | null> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/x-www-form-urlencoded") return null;
  const statedLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(statedLength) && statedLength > 16_384) return null;
  const reader = request.body?.getReader();
  if (!reader) return new URLSearchParams();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 16_384) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const form = new URLSearchParams(raw);
  if ([...form.keys()].length > 20 || [...form.keys()].some((key) => form.getAll(key).length > 1)) {
    return null;
  }
  return form;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function validateDafterOrigin(url: URL, requireOriginOnly = true): string {
  if (
    url.username ||
    url.password ||
    (requireOriginOnly && (url.pathname !== "/" || url.search || url.hash))
  ) {
    throw new Error("dafter_app_url_must_be_origin");
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
  ) {
    throw new Error("dafter_app_url_must_use_https");
  }
  return url.origin;
}

function vercelOrigin(domain: string): string {
  const hostname = domain.trim().replace(/^https?:\/\//i, "");
  const url = new URL(`https://${hostname}`);
  if (url.protocol !== "https:") throw new Error("dafter_app_url_must_use_https");
  return validateDafterOrigin(url);
}

export async function getDafterBaseUrl(request: Request): Promise<string> {
  const configured = await optionalOAuthVaultSecret("DAFTER_APP_URL");
  if (configured) return validateDafterOrigin(new URL(configured));

  const vercelDomain =
    process.env["VERCEL_PROJECT_PRODUCTION_URL"]?.trim() || process.env["VERCEL_URL"]?.trim();
  if (vercelDomain) return vercelOrigin(vercelDomain);

  const requestUrl = new URL(request.url);
  if (requestUrl.username || requestUrl.password) throw new Error("dafter_app_url_invalid");
  return validateDafterOrigin(requestUrl, false);
}

function parseBasicAuthorization(
  value: string | null,
): { clientId: string; clientSecret: string } | null {
  if (!value?.startsWith("Basic ")) return null;
  try {
    const decoded = atob(value.slice(6).trim());
    const separator = decoded.indexOf(":");
    if (separator < 1) return null;
    const decodeFormValue = (part: string) => decodeURIComponent(part.replace(/\+/g, " "));
    return {
      clientId: decodeFormValue(decoded.slice(0, separator)),
      clientSecret: decodeFormValue(decoded.slice(separator + 1)),
    };
  } catch {
    return null;
  }
}

export async function authenticateOAuthClient(
  request: Request,
  form: URLSearchParams,
): Promise<ServerClient | null> {
  const basic = parseBasicAuthorization(request.headers.get("authorization"));
  const formClientId = form.get("client_id");
  const formSecret = form.get("client_secret");
  if (basic && (formSecret || (formClientId && formClientId !== basic.clientId))) return null;
  const credentials =
    basic ??
    (formClientId && formSecret ? { clientId: formClientId, clientSecret: formSecret } : null);
  if (!credentials || credentials.clientId.length > 200 || credentials.clientSecret.length > 500)
    return null;

  const { data, error } = await supabaseAdmin
    .from("oauth_server_clients")
    .select("id,client_id,client_secret_hash,name,redirect_uris,allowed_scopes,is_active")
    .eq("client_id", credentials.clientId)
    .eq("is_active", true)
    .maybeSingle();
  if (error || !data) return null;
  const actualHash = await sha256Hex(credentials.clientSecret);
  if (!constantTimeEqual(actualHash, data.client_secret_hash)) return null;
  return data;
}

function exactAllowedRedirect(client: ServerClient, redirectUri: string): boolean {
  if (!client.redirect_uris.includes(redirectUri)) return false;
  try {
    const parsed = new URL(redirectUri);
    return (
      parsed.protocol === "https:" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1"
    );
  } catch {
    return false;
  }
}

function requestedScopes(raw: string | null, allowed: string[]): string[] | null {
  const scopes = [...new Set((raw ?? DEFAULT_SCOPE).split(/\s+/).filter(Boolean))];
  if (
    scopes.length === 0 ||
    scopes.some((scope) => !SUPPORTED_SCOPES.has(scope) || !allowed.includes(scope))
  )
    return null;
  return scopes;
}

export async function getAuthorizationDetails(input: {
  clientId: string;
  redirectUri: string;
  responseType: string;
  scope?: string | undefined;
  installationId?: string | undefined;
  state?: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: string;
}) {
  if (
    input.responseType !== "code" ||
    input.codeChallengeMethod !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.codeChallenge)
  ) {
    throw new Error("oauth_request_invalid");
  }
  const { data: client, error } = await supabaseAdmin
    .from("oauth_server_clients")
    .select("id,client_id,name,redirect_uris,allowed_scopes,is_active")
    .eq("client_id", input.clientId)
    .eq("is_active", true)
    .maybeSingle();
  if (error || !client || !exactAllowedRedirect(client as ServerClient, input.redirectUri)) {
    throw new Error("oauth_client_or_redirect_invalid");
  }
  const scopes = requestedScopes(input.scope ?? null, client.allowed_scopes);
  if (!scopes) throw new Error("oauth_scope_invalid");
  const requiresCatalogScope = scopes.includes("delivery_catalog:read") || scopes.includes("orders:write");
  // Modrator may omit installation_id; one is resolved per user at approval time.
  if (!requiresCatalogScope && input.installationId)
    throw new Error("oauth_installation_id_required");
  if (requiresCatalogScope && client.name !== "Modrator")
    throw new Error("oauth_installation_client_invalid");
  if (
    input.installationId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.installationId,
    )
  )
    throw new Error("oauth_installation_id_invalid");
  return {
    clientName: client.name,
    scopes,
    installationId: input.installationId ?? null,
    redirectUri: input.redirectUri,
    clientId: client.client_id,
  };
}

async function verifyAuthorizationRequest(input: {
  clientId: string;
  redirectUri: string;
  responseType: string;
  scope?: string | undefined;
  installationId?: string | undefined;
  state?: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: string;
}) {
  const details = await getAuthorizationDetails(input);
  const { data: client } = await supabaseAdmin
    .from("oauth_server_clients")
    .select("id,client_id,client_secret_hash,name,redirect_uris,allowed_scopes,is_active")
    .eq("client_id", details.clientId)
    .eq("is_active", true)
    .single();
  return { details, client: client as ServerClient };
}

export async function createAuthorizationCode(input: {
  userId: string;
  clientId: string;
  redirectUri: string;
  responseType: string;
  scope?: string | undefined;
  installationId?: string | undefined;
  state?: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: string;
}) {
  const { details, client } = await verifyAuthorizationRequest(input);
  const needsInstallation =
    details.scopes.includes("delivery_catalog:read") || details.scopes.includes("orders:write");
  if (needsInstallation && !details.installationId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing } = await (supabaseAdmin as any)
      .from("dafter_modrator_installations")
      .select("installation_id")
      .eq("user_id", input.userId)
      .eq("client_id", client.id)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    details.installationId =
      (existing?.installation_id as string | undefined) ?? crypto.randomUUID();
  }
  if (details.installationId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: registered, error: registrationError } = await (supabaseAdmin as any).rpc(
      "register_dafter_modrator_installation",
      {
        p_installation_id: details.installationId,
        p_user_id: input.userId,
        p_client_id: client.id,
      },
    );
    if (registrationError || registered !== true)
      throw new Error("oauth_installation_owner_conflict");
  }
  const code = randomToken(32);
  const { error } = await supabaseAdmin.from("oauth_authorization_codes").insert({
    code_hash: await sha256Hex(code),
    client_id: client.id,
    user_id: input.userId,
    redirect_uri: details.redirectUri,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    scopes: details.scopes,
    installation_id: details.installationId,
    expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  });
  if (error) throw new Error("oauth_code_issue_failed");
  const target = new URL(details.redirectUri);
  target.searchParams.set("code", code);
  if (input.state) target.searchParams.set("state", input.state);
  return target.toString();
}

export async function denyAuthorization(input: {
  clientId: string;
  redirectUri: string;
  responseType: string;
  scope?: string | undefined;
  installationId?: string | undefined;
  state?: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: string;
}) {
  const { details } = await verifyAuthorizationRequest(input);
  const target = new URL(details.redirectUri);
  target.searchParams.set("error", "access_denied");
  if (input.state) target.searchParams.set("state", input.state);
  return target.toString();
}

function parseBearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

export async function issueToken(request: Request): Promise<Response> {
  const form = await readOAuthForm(request);
  if (
    !form ||
    [...form.keys()].some((key) => key.length > 100) ||
    [...form.values()].some((value) => value.length > 8192)
  )
    return oauthError("invalid_request", 400);
  const client = await authenticateOAuthClient(request, form);
  if (!client) return oauthError("invalid_client", 401);
  const grantType = form.get("grant_type");

  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const redirectUri = form.get("redirect_uri") ?? "";
    const verifier = form.get("code_verifier") ?? "";
    if (!code || !redirectUri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))
      return oauthError("invalid_request", 400);
    const { data: authCode } = await supabaseAdmin
      .from("oauth_authorization_codes")
      .select(
        "id,user_id,client_id,installation_id,redirect_uri,code_challenge,scopes,expires_at,used_at",
      )
      .eq("code_hash", await sha256Hex(code))
      .eq("client_id", client.id)
      .maybeSingle();
    if (
      !authCode ||
      authCode.used_at ||
      Date.parse(authCode.expires_at) <= Date.now() ||
      authCode.redirect_uri !== redirectUri
    ) {
      return oauthError("invalid_grant", 400);
    }
    if (!constantTimeEqual(await pkceChallenge(verifier), authCode.code_challenge))
      return oauthError("invalid_grant", 400);
    const { data: consumed, error: consumeError } = await supabaseAdmin
      .from("oauth_authorization_codes")
      .update({ used_at: new Date().toISOString() })
      .eq("id", authCode.id)
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("id")
      .maybeSingle();
    if (consumeError || !consumed) return oauthError("invalid_grant", 400);

    const accessToken = randomToken(32);
    const refreshToken = randomToken(48);
    const { error: insertError } = await supabaseAdmin.from("oauth_server_tokens").insert({
      client_id: client.id,
      user_id: authCode.user_id,
      access_token_hash: await sha256Hex(accessToken),
      refresh_token_hash: await sha256Hex(refreshToken),
      scopes: authCode.scopes,
      installation_id: authCode.installation_id,
      expires_at: new Date(Date.now() + ACCESS_TOKEN_SECONDS * 1000).toISOString(),
      refresh_expires_at: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
    });
    if (insertError) return oauthError("server_error", 500);
    // The connection is usable from this instant, so anything already queued
    // for this workspace must leave now rather than wait for a page to open.
    if (authCode.installation_id && authCode.scopes.includes("delivery_catalog:read"))
      await dispatchModratorOutboxBounded(authCode.user_id);
    return json({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      refresh_token: refreshToken,
      scope: authCode.scopes.join(" "),
      ...(authCode.installation_id ? { installation_id: authCode.installation_id } : {}),
    });
  }

  if (grantType === "refresh_token") {
    const oldRefresh = form.get("refresh_token") ?? "";
    if (!oldRefresh) return oauthError("invalid_request", 400);
    const newAccess = randomToken(32);
    const newRefresh = randomToken(48);
    const oldRefreshHash = await sha256Hex(oldRefresh);
    const { data: previousToken } = await supabaseAdmin
      .from("oauth_server_tokens")
      .select("installation_id")
      .eq("client_id", client.id)
      .eq("refresh_token_hash", oldRefreshHash)
      .maybeSingle();
    const { data, error } = await supabaseAdmin.rpc("oauth_rotate_server_refresh_token", {
      p_client_row_id: client.id,
      p_old_refresh_token_hash: oldRefreshHash,
      p_new_access_token_hash: await sha256Hex(newAccess),
      p_new_refresh_token_hash: await sha256Hex(newRefresh),
    });
    const result = data?.[0];
    if (error || result?.status !== "ok") return oauthError("invalid_grant", 400);
    return json({
      access_token: newAccess,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      refresh_token: newRefresh,
      scope: result.scopes.join(" "),
      ...(previousToken?.installation_id ? { installation_id: previousToken.installation_id } : {}),
    });
  }
  return oauthError("unsupported_grant_type", 400);
}

export async function getUserInfo(request: Request): Promise<Response> {
  const token = parseBearer(request);
  if (!token) return oauthError("invalid_token", 401);
  const { data: row, error } = await supabaseAdmin
    .from("oauth_server_tokens")
    .select("user_id,scopes")
    .eq("access_token_hash", await sha256Hex(token))
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !row) return oauthError("invalid_token", 401);
  if (!row.scopes.includes(DEFAULT_SCOPE)) return oauthError("insufficient_scope", 403);
  const { data, error: userError } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
  if (userError || !data.user) return oauthError("invalid_token", 401);
  const user = data.user;
  const fullName = user.user_metadata?.["full_name"] ?? user.user_metadata?.["name"] ?? null;
  return json({
    sub: user.id,
    id: user.id,
    email: user.email ?? null,
    name: typeof fullName === "string" ? fullName : null,
  });
}

export async function revokeToken(request: Request): Promise<Response> {
  const form = await readOAuthForm(request);
  if (!form) return oauthError("invalid_request", 400);
  const client = await authenticateOAuthClient(request, form);
  if (!client) return oauthError("invalid_client", 401);
  const token = form.get("token") ?? "";
  if (token) {
    const tokenHash = await sha256Hex(token);
    const { data: row } = await supabaseAdmin
      .from("oauth_server_tokens")
      .select("id,token_family_id,client_id,installation_id")
      .or(`access_token_hash.eq.${tokenHash},refresh_token_hash.eq.${tokenHash}`)
      .maybeSingle();
    if (row && row.client_id === client.id) {
      await supabaseAdmin
        .from("oauth_server_tokens")
        .update({ revoked_at: new Date().toISOString() })
        .eq("token_family_id", row.token_family_id);
      if (row.installation_id) {
        const { count } = await supabaseAdmin
          .from("oauth_server_tokens")
          .select("id", { count: "exact", head: true })
          .eq("installation_id", row.installation_id)
          .is("revoked_at", null)
          .gt("refresh_expires_at", new Date().toISOString());
        if (count === 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (supabaseAdmin as any)
            .from("dafter_modrator_installations")
            .update({ status: "revoked", updated_at: new Date().toISOString() })
            .eq("installation_id", row.installation_id)
            .eq("client_id", client.id);
        }
      }
    }
  }
  return json({}, 200);
}

export async function oauthMetadata(request: Request): Promise<Response> {
  let issuer: string;
  try {
    issuer = await getDafterBaseUrl(request);
  } catch {
    return oauthError("server_configuration_error", 503);
  }
  return json({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/public/oauth/token`,
    userinfo_endpoint: `${issuer}/api/public/oauth/userinfo`,
    revocation_endpoint: `${issuer}/api/public/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...SUPPORTED_SCOPES],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    revocation_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
  });
}
