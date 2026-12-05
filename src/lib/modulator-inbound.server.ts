import { decryptWebhookSecret } from "@/lib/webhook-security";
import { readBodyBytesLimited, RequestBodyTooLargeError, safeRequestId } from "@/lib/api-security";

/* eslint-disable @typescript-eslint/no-explicit-any */
const MAX_BODY_BYTES = 1_000_000;
const TIMESTAMP_TOLERANCE_SECONDS = 300;
const EVENT_TYPES = new Set(["order.created", "order.updated"]);

const json = (payload: unknown, status: number, requestId: string) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });

function errorResponse(code: string, message: string, status: number, requestId: string) {
  return json({ error: { code, message, request_id: requestId } }, status, requestId);
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left[index]! ^ right[index]!;
  return mismatch === 0;
}

function decodeHex(value: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  return Uint8Array.from(value.match(/.{2}/g)!, (pair) => Number.parseInt(pair, 16));
}

async function hmacHex(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
}

function signatureParts(value: string): { timestamp: string; signature: string } | null {
  const parts = value.split(",").map((part) => part.split("=", 2));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signature = parts.find(([key]) => key === "v1")?.[1];
  return timestamp && signature ? { timestamp, signature } : null;
}

function validEvent(
  value: unknown,
): value is { id: string; type: string; data: Record<string, unknown> } {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    typeof event["id"] === "string" &&
    event["id"].length > 0 &&
    event["id"].length <= 200 &&
    typeof event["type"] === "string" &&
    EVENT_TYPES.has(event["type"]) &&
    !!event["data"] &&
    typeof event["data"] === "object" &&
    !Array.isArray(event["data"])
  );
}

async function findIntegration(db: any, workspaceId: string) {
  const { data, error } = await db
    .from("api_inbound_integrations")
    .select(
      "id,workspace_id,owner_user_id,secret_ciphertext,is_active,accepted_events,owner_user_id,success_count,failure_count",
    )
    .eq("workspace_id", workspaceId)
    .eq("provider", "modulator")
    .eq("is_active", true)
    .limit(10);
  if (error) throw error;
  return (data ?? [])[0] ?? null;
}

export async function handleModulatorInboundWebhook(request: Request) {
  const requestId = safeRequestId(request.headers.get("x-request-id"));
  if (request.method !== "POST")
    return errorResponse("method_not_allowed", "يجب استخدام POST", 405, requestId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as any;
  const workspaceId = request.headers.get("x-dafter-workspace");
  if (!workspaceId || !/^[0-9a-f-]{36}$/i.test(workspaceId)) {
    return errorResponse("unauthorized", "تعذر التحقق من Webhook", 401, requestId);
  }
  let rawBody: string;
  try {
    rawBody = new TextDecoder().decode(await readBodyBytesLimited(request.body, MAX_BODY_BYTES));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError)
      return errorResponse("payload_too_large", "حجم الطلب كبير جدًا", 413, requestId);
    return errorResponse("invalid_body", "تعذر قراءة الطلب", 400, requestId);
  }
  const signatureHeader = request.headers.get("x-dafter-signature") ?? "";
  const parts = signatureParts(signatureHeader);
  const headerEvent = request.headers.get("x-dafter-event");
  const headerDelivery = request.headers.get("x-dafter-delivery");
  if (!parts || !headerEvent || !headerDelivery)
    return errorResponse("unauthorized", "تعذر التحقق من Webhook", 401, requestId);
  const timestamp = Number(parts.timestamp);
  if (
    !Number.isSafeInteger(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - timestamp) > TIMESTAMP_TOLERANCE_SECONDS
  ) {
    return errorResponse("unauthorized", "تعذر التحقق من Webhook", 401, requestId);
  }
  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return errorResponse("invalid_payload", "جسم الطلب ليس JSON صالحًا", 400, requestId);
  }
  if (!validEvent(event) || event.id !== headerDelivery || event.type !== headerEvent) {
    return errorResponse("invalid_payload", "بيانات الحدث غير صالحة", 400, requestId);
  }
  let integrationId: string | null = null;
  let inboundEventId: string | null = null;
  try {
    const integration = await findIntegration(db, workspaceId);
    if (!integration)
      return errorResponse("unauthorized", "تعذر التحقق من Webhook", 401, requestId);
    integrationId = integration.id;
    const accepted = Array.isArray(integration.accepted_events) ? integration.accepted_events : [];
    if (!accepted.includes(event.type))
      return errorResponse("event_not_accepted", "نوع الحدث غير مقبول", 422, requestId);
    const encryptionKey = process.env["API_WEBHOOK_ENCRYPTION_KEY"];
    if (!encryptionKey)
      return errorResponse("integration_unavailable", "تعذر معالجة Webhook حاليًا", 503, requestId);
    const secret = await decryptWebhookSecret(integration.secret_ciphertext, encryptionKey);
    const expected = await hmacHex(secret, `${parts.timestamp}.${rawBody}`);
    const actual = decodeHex(parts.signature);
    if (!actual || !constantTimeEqual(expected, actual))
      return errorResponse("unauthorized", "تعذر التحقق من Webhook", 401, requestId);

    const sourceOrderId =
      typeof event.data["source_order_id"] === "string" ? event.data["source_order_id"] : null;
    let { data: inserted, error: insertError } = await db
      .from("api_inbound_events")
      .insert({
        integration_id: integration.id,
        provider_event_id: event.id,
        event_type: event.type,
        source_order_id: sourceOrderId,
        payload: event,
        status: "received",
      })
      .select("id")
      .maybeSingle();
    if (insertError?.code === "23505") {
      const { data: existingEvent, error: existingError } = await db
        .from("api_inbound_events")
        .select("id,status")
        .eq("integration_id", integration.id)
        .eq("provider_event_id", event.id)
        .maybeSingle();
      if (existingError || !existingEvent) throw existingError ?? new Error("event_lookup_failed");
      if (existingEvent.status === "processed" || existingEvent.status === "ignored")
        return json(
          { data: { received: true, processed: true, duplicate: true, event_id: event.id } },
          200,
          requestId,
        );
      const { error: reclaimError } = await db
        .from("api_inbound_events")
        .update({ status: "received", error_code: null, error_message: null })
        .eq("id", existingEvent.id);
      if (reclaimError) throw reclaimError;
      inserted = existingEvent;
    }
    if (insertError && insertError.code !== "23505") throw insertError;
    if (!inserted) throw new Error("event_claim_failed");
    inboundEventId = inserted.id;

    let orderId: string;
    if (!sourceOrderId) throw new Error("source_order_id_required");
    const result =
      event.type === "order.created"
        ? await db.rpc("dafter_inbound_create_order", {
            p_owner_user_id: integration.owner_user_id,
            p_source_order_id: sourceOrderId,
            p_payload: event,
          })
        : event.data["status"] === "cancelled"
          ? await db.rpc("dafter_inbound_cancel_order", {
              p_owner_user_id: integration.owner_user_id,
              p_source_order_id: sourceOrderId,
            })
          : { data: null, error: null };
    if (result.error) throw result.error;
    if (!result.data && event.type === "order.updated") {
      await db
        .from("api_inbound_events")
        .update({ status: "ignored", processed_at: new Date().toISOString() })
        .eq("id", inserted.id);
      await db
        .from("api_inbound_integrations")
        .update({
          last_received_at: new Date().toISOString(),
          success_count: (integration.success_count ?? 0) + 1,
        })
        .eq("id", integration.id);
      return json(
        { data: { received: true, processed: false, ignored: true, event_id: event.id } },
        200,
        requestId,
      );
    }
    orderId = result.data;
    await db
      .from("api_inbound_events")
      .update({
        status: "processed",
        target_order_id: orderId,
        processed_at: new Date().toISOString(),
      })
      .eq("id", inserted.id);
    await db
      .from("api_inbound_integrations")
      .update({
        last_received_at: new Date().toISOString(),
        success_count: (integration.success_count ?? 0) + 1,
      })
      .eq("id", integration.id);
    return json(
      { data: { received: true, processed: true, event_id: event.id, order_id: orderId } },
      200,
      requestId,
    );
  } catch (error) {
    console.error(
      "[modulator-inbound] processing failed",
      error instanceof Error ? error.message : "unknown",
    );
    return errorResponse(
      "processing_failed",
      "تعذر معالجة الطلب؛ سيُعاد إرساله تلقائيًا",
      503,
      requestId,
    );
  }
}
