/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";
import { authenticateModratorRequest } from "./modrator-auth.server";
import { dispatchIntegrationOutboxEvents } from "./integration-dispatcher.server";
import {
  extractModratorProductMissingFields,
  modratorProductSchema,
} from "./modrator-product-contract";

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

export async function receiveModratorProduct(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > 1_000_000)
    return json({ error: "payload_too_large" }, 413);

  const auth = await authenticateModratorRequest(request, "products:write");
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

  const parsed = modratorProductSchema.safeParse(input);
  if (!parsed.success) {
    return json(
      {
        error: "validation_error",
        missing_fields: extractModratorProductMissingFields(parsed.error),
      },
      422,
    );
  }
  if (parsed.data.installation_id && parsed.data.installation_id !== installationId)
    return json({ error: "installation_mismatch" }, 403);

  const headerEventKey = request.headers.get("idempotency-key");
  const bodyEventKey = parsed.data.idempotency_key;
  if (headerEventKey && bodyEventKey && headerEventKey !== bodyEventKey)
    return json({ error: "idempotency_key_mismatch" }, 422);

  const payloadHash = await sha256Hex(JSON.stringify(parsed.data));
  const eventKey = headerEventKey ?? bodyEventKey ?? `auto:${payloadHash}`;
  if (!eventKey.trim() || eventKey.length > 200)
    return json({ error: "idempotency_key_invalid" }, 422);

  const payload: Record<string, unknown> = {
    event: parsed.data.event,
    modrator_product_id: parsed.data.modrator_product_id,
    occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
    installation_id: installationId,
    idempotency_key: eventKey,
  };
  if (parsed.data.name !== undefined) payload["name"] = parsed.data.name;
  if (parsed.data.image_url !== undefined) payload["image_url"] = parsed.data.image_url;
  if (parsed.data.purchase_price !== undefined)
    payload["purchase_price"] = parsed.data.purchase_price;

  const token = (request.headers.get("authorization") ?? "").slice(7).trim();
  const { data, error } = await (supabaseAdmin as any).rpc("apply_modrator_product_event", {
    p_user_id: auth.userId,
    p_installation_id: installationId,
    p_token_hash: await sha256Hex(token),
    p_payload_hash: payloadHash,
    p_payload: payload,
  });

  const result = data as Record<string, unknown> | null;
  if (error) {
    const invalidAuthorization = error.code === "42501";
    return json(
      {
        error: invalidAuthorization
          ? "invalid_installation_authorization"
          : "product_processing_failed",
      },
      invalidAuthorization ? 403 : 503,
    );
  }
  if (!result) return json({ error: "product_processing_failed" }, 503);

  const status = typeof result["http_status"] === "number" ? result["http_status"] : 200;
  if (status < 300)
    await dispatchIntegrationOutboxEvents({ appSlug: "kassebni", userId: auth.userId });
  return json(result, status);
}
