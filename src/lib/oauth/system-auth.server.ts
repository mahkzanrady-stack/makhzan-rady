import { constantTimeEqual } from "./crypto.server";
import { optionalOAuthVaultSecret } from "./vault.server";

function bearerToken(request: Request): string | undefined {
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return undefined;
  return authorization.slice("Bearer ".length).trim() || undefined;
}

export async function isAuthorizedSystemRequest(request: Request): Promise<boolean> {
  const headerKey = request.headers.get("x-system-cron-key")?.trim() || undefined;
  const bearer = bearerToken(request);
  const presentedSecrets = new Set([headerKey, bearer].filter((value): value is string => !!value));
  if (presentedSecrets.size === 0) return false;

  const configuredSecret = await optionalOAuthVaultSecret("SYSTEM_DISPATCH_SECRET");
  if (!configuredSecret) return false;

  for (const presented of presentedSecrets) {
    if (constantTimeEqual(presented, configuredSecret)) return true;
  }
  return false;
}
