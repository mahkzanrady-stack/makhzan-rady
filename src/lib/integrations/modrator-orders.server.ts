import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";
import { authenticateModratorRequest } from "./modrator-auth.server";
import { dispatchModratorOutboxBounded } from "./modrator-dispatcher.server";
import { dispatchIntegrationOutboxEvents } from "./integration-dispatcher.server";
import { extractModratorOrderMissingFields, modratorOrderSchema } from "./modrator-order-contract";

type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export function escapeSqlLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
/**
 * RPC payload for apply_modrator_order_event: keys explicitly sent as null must
 * stay present so PostgreSQL `p_payload ? 'key'` distinguishes explicit null
 * from an absent key (partial updates never zero absent fields). Keys that
 * were never sent stay absent. Only occurred_at/idempotency_key are filled in
 * from trusted sources when missing.
 */
export function buildModratorRpcPayload(
  rawInput: unknown,
  fallbackOccurredAt: string,
  eventKey: string,
): { [key: string]: Json } {
  const base =
    rawInput !== null && typeof rawInput === "object" && !Array.isArray(rawInput)
      ? (rawInput as { [key: string]: Json })
      : {};
  const payload: { [key: string]: Json } = { ...base };
  if (
    payload["occurred_at"] === null ||
    payload["occurred_at"] === undefined ||
    payload["occurred_at"] === ""
  ) {
    payload["occurred_at"] = fallbackOccurredAt;
  }
  if (Array.isArray(payload["items"])) {
    payload["items"] = payload["items"].map((entry) => {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const orderItem = { ...entry };
      delete orderItem["image_url"];
      delete orderItem["purchase_price"];
      return orderItem;
    });
  }
  payload["idempotency_key"] = eventKey;
  return payload;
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
  const tokenHash = await sha256Hex((request.headers.get("authorization") ?? "").slice(7).trim());
  const { data, error } = await supabaseAdmin.rpc("apply_modrator_order_event", {
    p_user_id: auth.userId,
    p_installation_id: installationId,
    p_token_hash: tokenHash,
    p_payload_hash: payloadHash,
    p_payload: buildModratorRpcPayload(
      input,
      parsed.data.occurred_at ?? new Date().toISOString(),
      eventKey,
    ),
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
  if (status < 300) {
    if (parsed.data.order_reference && result["reason"] !== "stale_event") {
      // Generated Supabase types do not include the RPC until types are regenerated.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: referenceData, error: referenceError } = await (supabaseAdmin as any).rpc(
        "set_modrator_order_reference",
        {
          p_user_id: auth.userId,
          p_installation_id: installationId,
          p_token_hash: tokenHash,
          p_modrator_order_id: parsed.data.modrator_order_id,
          p_order_reference: parsed.data.order_reference,
        },
      );
      const referenceResult = referenceData as Record<string, unknown> | null;
      if (
        referenceError ||
        !referenceResult ||
        (typeof referenceResult["http_status"] === "number" &&
          referenceResult["http_status"] >= 300)
      ) {
        return json({ error: "order_reference_processing_failed" }, 503);
      }
      await dispatchIntegrationOutboxEvents({ appSlug: "kassebni", userId: auth.userId });
    }
    await dispatchModratorOutboxBounded(auth.userId);
  }
  return json(result, status);
}
