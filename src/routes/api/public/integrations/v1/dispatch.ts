import { createFileRoute } from "@tanstack/react-router";
import { isAuthorizedSystemRequest } from "@/lib/oauth/system-auth.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";
import { jsonResponse } from "@/lib/integrations/integration-common.server";
import {
  dispatchAllIntegrationOutboxEvents,
  dispatchIntegrationOutboxEvents,
} from "@/lib/integrations/integration-dispatcher.server";

async function resolveBearerUserId(request: Request): Promise<string | null> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return null;
  const tokenHash = await sha256Hex(match[1].trim());
  const { data } = await (supabaseAdmin as any)
    .from("oauth_server_tokens")
    .select("user_id, expires_at, revoked_at")
    .eq("access_token_hash", tokenHash)
    .maybeSingle();
  if (!data) return null;
  const row = data as { user_id: string; expires_at: string; revoked_at: string | null };
  if (row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row.user_id;
}

async function handleDispatch(request: Request) {
  const url = new URL(request.url);
  const appSlug = url.searchParams.get("app");

  const isSystem = await isAuthorizedSystemRequest(request);
  let userId: string | null = null;
  if (!isSystem) {
    userId = await resolveBearerUserId(request);
    if (!userId) {
      return jsonResponse({ error: "invalid_bearer_token" }, 401);
    }
  }

  try {
    if (appSlug) {
      const result = await dispatchIntegrationOutboxEvents({
        appSlug,
        userId,
        limit: 50,
      });
      return jsonResponse({ app: appSlug, ...result });
    }
    const results = await dispatchAllIntegrationOutboxEvents({ userId, limit: 50 });
    return jsonResponse({ apps: results });
  } catch {
    return jsonResponse({ error: "dispatch_failed" }, 500);
  }
}

export const Route = createFileRoute("/api/public/integrations/v1/dispatch")({
  server: {
    handlers: {
      GET: async ({ request }) => handleDispatch(request),
      POST: async ({ request }) => handleDispatch(request),
    },
  },
});
