import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { randomToken, sha256Hex } from "./crypto.server";
import { optionalOAuthVaultSecret } from "./vault.server";

export async function createModratorProviderClient({
  name,
  redirectUri,
}: {
  name: string;
  redirectUri: string;
}) {
  const normalizedName = name.trim();
  const normalizedRedirectUri = redirectUri.trim();
  let callback: URL;
  let modratorOrigin: URL;
  try {
    callback = new URL(normalizedRedirectUri);
    modratorOrigin = new URL(
      (await optionalOAuthVaultSecret("MODRATOR_APP_ORIGIN")) ?? "https://modrator.vercel.app",
    );
  } catch {
    throw new Error("modrator_client_callback_invalid");
  }
  if (
    callback.protocol !== "https:" ||
    callback.origin !== modratorOrigin.origin ||
    modratorOrigin.protocol !== "https:" ||
    callback.username !== "" ||
    callback.password !== "" ||
    callback.hash !== ""
  ) {
    throw new Error("modrator_client_callback_invalid");
  }

  const clientId = `dafter_${randomToken(24)}`;
  const clientSecret = `dafter_secret_${randomToken(48)}`;
  const { error } = await supabaseAdmin.from("oauth_server_clients").insert({
    client_id: clientId,
    client_secret_hash: await sha256Hex(clientSecret),
    name: normalizedName,
    redirect_uris: [normalizedRedirectUri],
    allowed_scopes: ["user:profile", "delivery_catalog:read", "orders:write"],
    is_active: true,
  });
  if (error) throw new Error("oauth_client_registration_failed");
  return { clientId, clientSecret };
}

export type IntegrationAppRow = {
  id: string;
  slug: string;
  name: string;
  is_active: boolean;
  allowed_scopes: string[] | null;
  webhook_secret_name: string | null;
  origin_secret_name: string | null;
  signature_header: string;
  default_environment: string;
};

/**
 * Generic provider-client registration for any integration app.
 * Reads the app row from `integration_apps` and resolves the app origin
 * from the Vault secret named by `integration_apps.origin_secret_name`.
 */
export async function createIntegrationProviderClient({
  appSlug,
  name,
  redirectUri,
  allowedScopes,
}: {
  appSlug: string;
  name: string;
  redirectUri: string;
  allowedScopes?: string[];
}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: appData, error: appError } = await (supabaseAdmin as any)
    .from("integration_apps")
    .select(
      "id,slug,name,is_active,allowed_scopes,webhook_secret_name,origin_secret_name,signature_header,default_environment",
    )
    .eq("slug", appSlug)
    .maybeSingle();
  const app = appData as IntegrationAppRow | null;
  if (appError || !app || !app.is_active) {
    throw new Error(`integration_app_not_found:${appSlug}`);
  }

  const originSecretName = app.origin_secret_name ?? "";
  const originValue = originSecretName
    ? await optionalOAuthVaultSecret(originSecretName)
    : undefined;
  if (!originValue) {
    throw new Error(`missing_app_origin:${originSecretName}`);
  }

  const normalizedName = name.trim();
  const normalizedRedirectUri = redirectUri.trim();
  let callback: URL;
  let appOrigin: URL;
  try {
    callback = new URL(normalizedRedirectUri);
    appOrigin = new URL(originValue);
  } catch {
    throw new Error("integration_client_callback_invalid");
  }
  if (
    callback.protocol !== "https:" ||
    callback.origin !== appOrigin.origin ||
    appOrigin.protocol !== "https:" ||
    callback.username !== "" ||
    callback.password !== "" ||
    callback.hash !== ""
  ) {
    throw new Error("integration_client_callback_invalid");
  }

  const clientId = `dafter_${randomToken(24)}`;
  const clientSecret = `dafter_secret_${randomToken(48)}`;
  const { error } = await supabaseAdmin.from("oauth_server_clients").insert({
    client_id: clientId,
    client_secret_hash: await sha256Hex(clientSecret),
    name: normalizedName,
    redirect_uris: [normalizedRedirectUri],
    allowed_scopes:
      allowedScopes && allowedScopes.length > 0 ? allowedScopes : (app.allowed_scopes ?? []),
    is_active: true,
  });
  if (error) throw new Error("oauth_client_registration_failed");
  return { clientId, clientSecret, app };
}
