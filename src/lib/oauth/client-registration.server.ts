import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { randomToken, sha256Hex } from "./crypto.server";

export async function createModratorProviderClient() {
  const redirectUri = process.env["MODRATOR_DAFTER_REDIRECT_URI"]?.trim();
  const modratorOrigin = (
    process.env["MODRATOR_APP_ORIGIN"] ?? "https://modrator.vercel.app"
  ).replace(/\/$/, "");
  if (!redirectUri) throw new Error("modrator_client_callback_not_configured");
  let callback: URL;
  try {
    callback = new URL(redirectUri);
  } catch {
    throw new Error("modrator_client_callback_invalid");
  }
  if (callback.protocol !== "https:" || callback.origin !== new URL(modratorOrigin).origin) {
    throw new Error("modrator_client_callback_invalid");
  }

  const clientId = `dafter_${randomToken(24)}`;
  const clientSecret = `dafter_secret_${randomToken(48)}`;
  const { error } = await supabaseAdmin.from("oauth_server_clients").insert({
    client_id: clientId,
    client_secret_hash: await sha256Hex(clientSecret),
    name: "Modrator",
    redirect_uris: [redirectUri],
    allowed_scopes: ["user:profile"],
    is_active: true,
  });
  if (error) throw new Error("oauth_client_registration_failed");
  return { clientId, clientSecret, redirectUri, scopes: ["user:profile"] };
}
