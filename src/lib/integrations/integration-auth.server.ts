/**
 * Unified bearer authentication for integration API routes (Phase 4/5).
 *
 * Chain: active non-expired non-revoked bearer token -> active OAuth client
 * -> active installation in `integration_installations` linked to an active
 * app in `integration_apps` -> required scope present in token scopes ->
 * optional `x-dafter-installation-id` header match -> optional
 * `x-integration-environment` header match (422 `environment_mismatch`).
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";

export type IntegrationAuthContext = {
  userId: string;
  clientId: string;
  appSlug: string;
  installationId: string;
  environment: string;
  scopes: string[];
};

export type IntegrationAuthResult =
  | ({ error: null } & IntegrationAuthContext)
  | {
      error:
        | "invalid_bearer_token"
        | "insufficient_scope"
        | "installation_mismatch"
        | "environment_mismatch";
      status: number;
    };

export async function authenticateIntegrationRequest(
  request: Request,
  requiredScope: string | readonly string[],
): Promise<IntegrationAuthResult> {
  const required = Array.isArray(requiredScope) ? requiredScope : [requiredScope];

  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) {
    return { error: "invalid_bearer_token", status: 401 };
  }

  const tokenHash = await sha256Hex(match[1].trim());

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: tokenData } = await (supabaseAdmin as any)
    .from("oauth_server_tokens")
    .select("id, client_id, user_id, scopes, expires_at, revoked_at, installation_id")
    .eq("access_token_hash", tokenHash)
    .maybeSingle();

  if (!tokenData) {
    return { error: "invalid_bearer_token", status: 401 };
  }

  const token = tokenData as {
    id: string;
    client_id: string;
    user_id: string;
    scopes: string[] | null;
    expires_at: string;
    revoked_at: string | null;
    installation_id: string | null;
  };

  if (token.revoked_at || new Date(token.expires_at).getTime() <= Date.now()) {
    return { error: "invalid_bearer_token", status: 401 };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: clientData } = await (supabaseAdmin as any)
    .from("oauth_server_clients")
    .select("id, is_active")
    .eq("id", token.client_id)
    .maybeSingle();
  if (!clientData || !(clientData as { is_active: boolean }).is_active) {
    return { error: "invalid_bearer_token", status: 401 };
  }

  if (!token.installation_id) {
    return { error: "installation_mismatch", status: 403 };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: installationData } = await (supabaseAdmin as any)
    .from("integration_installations")
    .select("installation_id, user_id, client_id, environment, status, app_id")
    .eq("installation_id", token.installation_id)
    .eq("user_id", token.user_id)
    .eq("client_id", token.client_id)
    .maybeSingle();

  if (!installationData) {
    return { error: "installation_mismatch", status: 403 };
  }

  const installation = installationData as {
    installation_id: string;
    user_id: string;
    client_id: string;
    environment: string;
    status: string;
    app_id: string;
  };

  if (installation.status !== "active") {
    return { error: "installation_mismatch", status: 403 };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: appData } = await (supabaseAdmin as any)
    .from("integration_apps")
    .select("slug, is_active")
    .eq("id", installation.app_id)
    .maybeSingle();

  if (!appData || !(appData as { is_active: boolean }).is_active) {
    return { error: "installation_mismatch", status: 403 };
  }
  const appSlug = (appData as { slug: string }).slug;

  const headerInstallation = request.headers.get("x-dafter-installation-id");
  if (headerInstallation && headerInstallation !== token.installation_id) {
    return { error: "installation_mismatch", status: 403 };
  }

  const headerEnvironment = request.headers.get("x-integration-environment");
  if (headerEnvironment && headerEnvironment !== installation.environment) {
    return { error: "environment_mismatch", status: 422 };
  }

  const scopes = token.scopes ?? [];
  const hasScope = required.some((s) => scopes.includes(s));
  if (!hasScope) {
    return { error: "insufficient_scope", status: 403 };
  }

  return {
    error: null,
    userId: token.user_id,
    clientId: token.client_id,
    appSlug,
    installationId: token.installation_id,
    environment: installation.environment,
    scopes,
  };
}
