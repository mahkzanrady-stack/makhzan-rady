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
