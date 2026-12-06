/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requiredOAuthVaultSecret } from "@/lib/oauth/vault.server";

const encoder = new TextEncoder();
async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join(
    "",
  );
}

function retryDelay(attempt: number) {
  if (attempt <= 1) return 60_000;
  if (attempt === 2) return 5 * 60_000;
  return 15 * 60_000;
}

function safeWebhookUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("modrator_webhook_url_invalid");
  }
  return url.toString();
}

function endpointSecretName(eventType: string) {
  if (eventType.startsWith("order.")) return "MODRATOR_WEBHOOK_URL";
  if (eventType === "governorate.upsert" || eventType === "delivery_zone.upsert")
    return "MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL";
  throw new Error("unsupported_modrator_event_type");
}

export async function dispatchModratorOutbox(userId?: string, limit = 50) {
  const db = supabaseAdmin as any;
  const secret = await requiredOAuthVaultSecret("MODRATOR_WEBHOOK_SECRET");
  let query = db
    .from("integration_outbox_events")
    .select("id,user_id,event_type,idempotency_key,payload,attempts,status")
    .eq("provider", "modrator")
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at")
    .limit(limit);
  // A per-user dispatch may also deliver the shared (NULL owner) governorate catalog,
  // but never drains another user's private delivery-zone or order events.
  if (userId) query = query.or(`user_id.is.null,user_id.eq.${userId}`);
  const { data: events, error } = await query;
  if (error) throw error;
  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const event of events ?? []) {
    const attempts = Number(event.attempts ?? 0) + 1;
    await db
      .from("integration_outbox_events")
      .update({ status: "processing", attempts, updated_at: new Date().toISOString() })
      .eq("id", event.id)
      .in("status", ["pending", "failed"]);
    try {
      const endpoint = safeWebhookUrl(
        await requiredOAuthVaultSecret(endpointSecretName(event.event_type)),
      );
      const body = JSON.stringify({
        ...event.payload,
        event_type: event.event_type,
        event_id: event.id,
        idempotency_key: event.idempotency_key,
      });
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-modrator-signature": `sha256=${await hmacHex(secret, body)}`,
          "idempotency-key": event.idempotency_key,
        },
        body,
      });
      if (!response.ok) throw new Error(`modrator_http_${response.status}`);
      await db
        .from("integration_outbox_events")
        .update({
          status: "delivered",
          delivered_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", event.id);
      results.push({ id: event.id, status: "delivered" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "dispatch_failed";
      await db
        .from("integration_outbox_events")
        .update({
          status: "failed",
          last_error: message.slice(0, 1000),
          next_attempt_at: new Date(Date.now() + retryDelay(attempts)).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", event.id);
      results.push({ id: event.id, status: "failed", error: message });
    }
  }
  return { processed: results.length, results };
}
