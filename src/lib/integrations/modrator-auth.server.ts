import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";

export type ModratorAuthResult =
  | { userId: string; installationId: string | null; error: null }
  | { userId: null; error: "invalid_bearer_token" | "insufficient_scope" };

export async function authenticateModratorRequest(
  request: Request,
  requiredScope: string | readonly string[],
): Promise<ModratorAuthResult> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return { userId: null, error: "invalid_bearer_token" };
  const token = header.slice(7).trim();
  if (token.length < 16 || token.length > 8192)
    return { userId: null, error: "invalid_bearer_token" };

  const tokenHash = await sha256Hex(token);
  const { data: tokenRow, error } = await supabaseAdmin
    .from("oauth_server_tokens")
    .select("user_id,client_id,scopes,installation_id")
    .eq("access_token_hash", tokenHash)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !tokenRow) return { userId: null, error: "invalid_bearer_token" };

  const { data: client, error: clientError } = await supabaseAdmin
    .from("oauth_server_clients")
    .select("name,is_active")
    .eq("id", tokenRow.client_id)
    .eq("name", "Modrator")
    .eq("is_active", true)
    .maybeSingle();
  if (clientError || !client || !client.is_active)
    return { userId: null, error: "invalid_bearer_token" };

  const allowedScopes = Array.isArray(requiredScope) ? requiredScope : [requiredScope];
  if (
    !Array.isArray(tokenRow.scopes) ||
    !allowedScopes.some((scope) => tokenRow.scopes.includes(scope))
  )
    return { userId: null, error: "insufficient_scope" };

  const requiresInstallation = allowedScopes.some(
    (scope) =>
      scope === "delivery_catalog:read" || scope === "orders:write" || scope === "products:write",
  );
  if (requiresInstallation) {
    if (!tokenRow.installation_id) return { userId: null, error: "insufficient_scope" };
    const { data: installation, error: installationError } = await supabaseAdmin
      .from("integration_installations")
      .select("installation_id,integration_apps!inner(slug,is_active)")
      .eq("installation_id", tokenRow.installation_id)
      .eq("user_id", tokenRow.user_id)
      .eq("client_id", tokenRow.client_id)
      .eq("environment", "live")
      .eq("status", "active")
      .eq("integration_apps.slug", "modrator")
      .eq("integration_apps.is_active", true)
      .maybeSingle();
    if (installationError || !installation) return { userId: null, error: "invalid_bearer_token" };
  }

  return {
    userId: tokenRow.user_id,
    installationId: tokenRow.installation_id ?? null,
    error: null,
  };
}
