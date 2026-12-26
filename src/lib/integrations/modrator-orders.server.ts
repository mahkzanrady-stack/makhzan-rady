import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";
import { authenticateModratorRequest } from "./modrator-auth.server";
import { dispatchModratorOutboxBounded } from "./modrator-dispatcher.server";
import { extractModratorOrderMissingFields, modratorOrderSchema } from "./modrator-order-contract";

export function escapeSqlLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}
export async function receiveModratorOrder(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > 1_000_000)
    return json({ error: "payload_too_large" }, 413);
  // The installation-bound OAuth bearer token (orders:write) is the sole authority for this
  // route. No shared webhook secret or manual interface setup is required for order sync.
  const auth = await authenticateModratorRequest(request, "orders:write");
  if (!auth.userId)
    return json({ error: auth.error }, auth.error === "insufficient_scope" ? 403 : 401);
  const installationId = request.headers.get("x-dafter-installation-id");
  if (!installationId || installationId !== auth.installationId)
    return json({ error: "installation_mismatch" }, 403);
  let input: unknown;
  try {
    input = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_json" }, 422);
  }
  const parsed = modratorOrderSchema.safeParse(input);
  if (!parsed.success) {
    return json(
      {
        error: "validation_error",
        missing_fields: extractModratorOrderMissingFields(parsed.error),
      },
      422,
    );
  }
  if (parsed.data.installation_id && parsed.data.installation_id !== installationId)
    return json({ error: "installation_mismatch" }, 403);
  const eventKey = request.headers.get("idempotency-key") ?? parsed.data.idempotency_key;
  if (!eventKey || eventKey.length > 200 || !eventKey.trim())
    return json({ error: "idempotency_key_required" }, 422);
  if (parsed.data.idempotency_key && parsed.data.idempotency_key !== eventKey)
    return json({ error: "idempotency_key_mismatch" }, 422);
  const payloadHash = await sha256Hex(rawBody);
  const { data, error } = await supabaseAdmin.rpc("apply_modrator_order_event", {
    p_user_id: auth.userId,
    p_installation_id: installationId,
    p_token_hash: await sha256Hex((request.headers.get("authorization") ?? "").slice(7).trim()),
    p_payload_hash: payloadHash,
    p_payload: {
      ...parsed.data,
      occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
      idempotency_key: eventKey,
    },
  });
  // Only non-sensitive error codes are returned or retained; never the raw payload or credentials.
  const result = data as Record<string, unknown> | null;
  if (error) {
    const invalidAuthorization = error.code === "42501";
    const code = invalidAuthorization
      ? "invalid_installation_authorization"
      : "order_processing_failed";
    if (!invalidAuthorization)
      await supabaseAdmin.from("integration_inbox_events").upsert(
        {
          user_id: auth.userId,
          installation_id: installationId,
          event_key: `failure:${payloadHash}`,
          event_type: parsed.data.event,
          payload_hash: payloadHash,
          result: { error: code, retryable: true },
        },
        { onConflict: "user_id,installation_id,event_key", ignoreDuplicates: true },
      );
    return json({ error: code }, invalidAuthorization ? 403 : 503);
  }
  if (!result) return json({ error: "order_processing_failed" }, 503);
  const status = typeof result["http_status"] === "number" ? result["http_status"] : 200;
  if (status < 300) await dispatchModratorOutboxBounded(auth.userId);
  return json(result, status);
}
