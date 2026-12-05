import { OAUTH_SCOPES, OAUTH_SCOPE_LABELS } from "./apps";

function normalizeTrustedOrigin(raw: string | undefined | null): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    if (url.protocol !== "https:" && !isLocalOrigin(url)) return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isLocalOrigin(url: URL): boolean {
  return (
    process.env["NODE_ENV"] !== "production" &&
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  );
}

/**
 * Select an issuer only from explicit canonical configuration or deployment-provider
 * environment values. In production, an arbitrary request Host/X-Forwarded-Host is
 * never used to mint OAuth endpoints.
 */
export function resolveOAuthIssuer(request: Request): string | null {
  const configured = normalizeTrustedOrigin(process.env["OAUTH_ISSUER_URL"]);
  if (configured) return configured;

  const provider = process.env["VERCEL"]
    ? process.env["VERCEL_ENV"] === "production"
      ? process.env["VERCEL_PROJECT_PRODUCTION_URL"] || process.env["VERCEL_URL"]
      : process.env["VERCEL_URL"] || process.env["VERCEL_PROJECT_PRODUCTION_URL"]
    : process.env["CF_PAGES_URL"] ||
      process.env["CF_PAGES_CANONICAL_URL"] ||
      process.env["DEPLOY_PRIME_URL"] ||
      process.env["URL"];
  const providerOrigin = normalizeTrustedOrigin(provider);
  if (providerOrigin) return providerOrigin;

  if (process.env["NODE_ENV"] !== "production") {
    try {
      const requestUrl = new URL(request.url);
      if (isLocalOrigin(requestUrl)) return requestUrl.origin;
    } catch {
      // Fail closed below.
    }
  }
  return null;
}

export function getOAuthServerMetadata(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/public/oauth/token`,
    revocation_endpoint: `${issuer}/api/public/oauth/revoke`,
    introspection_endpoint: `${issuer}/api/public/oauth/introspect`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    revocation_endpoint_auth_methods_supported: [
      "client_secret_basic",
      "client_secret_post",
      "none",
    ],
    introspection_endpoint_auth_methods_supported: [
      "client_secret_basic",
      "client_secret_post",
      "none",
    ],
    scopes_supported: [...OAUTH_SCOPES],
    require_request_uri_registration: false,
    tls_required: issuer.startsWith("https://"),
  };
}

export function getOAuthScopeDescriptions() {
  return OAUTH_SCOPES.map((scope) => ({ scope, description: OAUTH_SCOPE_LABELS[scope] }));
}
