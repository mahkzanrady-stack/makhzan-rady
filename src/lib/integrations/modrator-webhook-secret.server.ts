import { optionalOAuthVaultSecret } from "@/lib/oauth/vault.server";
import { authenticateModratorRequest } from "./modrator-auth.server";

function json(data: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
}

export async function getModratorWebhookSecret(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const auth = await authenticateModratorRequest(request, [
    "orders:write",
    "delivery_catalog:read",
  ]);
  if (auth.error === "invalid_bearer_token") return json({ error: auth.error }, 401);
  if (auth.error === "insufficient_scope") return json({ error: auth.error }, 403);
  if (auth.error) return json({ error: "invalid_bearer_token" }, 401);

  const installationId = request.headers.get("x-dafter-installation-id");
  if (!installationId || installationId !== auth.installationId)
    return json({ error: "installation_mismatch" }, 403);

  const secret = (await optionalOAuthVaultSecret("MODRATOR_WEBHOOK_SECRET"))?.trim();
  if (!secret || secret.length < 32 || secret.length > 512)
    return json({ error: "webhook_secret_not_configured" }, 503);

  return Response.json({ secret }, { status: 200, headers: { "cache-control": "no-store" } });
}
