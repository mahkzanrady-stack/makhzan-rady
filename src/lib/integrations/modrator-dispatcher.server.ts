/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requiredOAuthVaultSecret } from "@/lib/oauth/vault.server";
import {
  buildCatalogEnvelope,
  CATALOG_MANUAL_REQUEUE_AT,
  catalogRetryDelayMs,
  classifyCatalogFailure,
  hmacSha256Hex,
  isCatalogAckAccepted,
  MAX_CATALOG_DELIVERY_ATTEMPTS,
} from "./modrator-delivery-contract";

function retryDelay(attempt: number) {
  if (attempt <= 1) return 60_000;
  if (attempt === 2) return 5 * 60_000;
  return 15 * 60_000;
}

function safeWebhookUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("modrator_webhook_url_invalid");
  return url.toString();
}

function endpointSecretName(eventType: string) {
  if (eventType.startsWith("order.")) return "MODRATOR_WEBHOOK_URL";
  if (eventType === "governorate.upsert" || eventType === "delivery_zone.upsert")
    return "MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL";
  throw new Error("unsupported_modrator_event_type");
}

function isCatalogEvent(eventType: string) {
  return eventType === "governorate.upsert" || eventType === "delivery_zone.upsert";
}

function safeFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "no_active_modrator_installation") return message;
  const match = message.match(/^(modrator_http_\d{3})(?:_([a-zA-Z0-9:-]{1,80}))?/);
  if (match) return match[2] ? `${match[1]}_${match[2]}` : (match[1] ?? "modrator_http_error");
  return "dispatch_transport_or_configuration_failure";
}

async function activeInstallations(userId: string | null) {
  const db = supabaseAdmin as any;
  let query = db
    .from("dafter_modrator_installations")
    .select("installation_id,user_id,client_id")
    .eq("status", "active");
  if (userId) query = query.eq("user_id", userId);
  const { data, error } = await query.order("created_at").limit(500);
  if (error) throw new Error("modrator_installations_lookup_failed");
  const installations = [];
  for (const installation of data ?? []) {
    const { data: client, error: clientError } = await db
      .from("oauth_server_clients")
      .select("id")
      .eq("id", installation.client_id)
      .eq("name", "Modrator")
      .eq("is_active", true)
      .maybeSingle();
    if (clientError) throw new Error("modrator_installation_client_lookup_failed");
    if (!client) continue;
    const { data: token, error: tokenError } = await db
      .from("oauth_server_tokens")
      .select("id")
      .eq("client_id", installation.client_id)
      .eq("user_id", installation.user_id)
      .eq("installation_id", installation.installation_id)
      .contains("scopes", ["delivery_catalog:read"])
      .is("revoked_at", null)
      .gt("refresh_expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();
    if (tokenError) throw new Error("modrator_installation_token_lookup_failed");
    if (token) installations.push(installation);
  }
  return installations;
}

async function deliverEvent(endpoint: string, secret: string, event: any, installationId?: string) {
  const catalogEvent = isCatalogEvent(event.event_type);
  const payload = catalogEvent
    ? buildCatalogEnvelope({
        payload: event.payload,
        eventType: event.event_type,
        eventId: event.id,
        idempotencyKey: event.idempotency_key,
        installationId: installationId!,
      })
    : {
        ...event.payload,
        event_type: event.event_type,
        event_id: event.id,
        idempotency_key: event.idempotency_key,
      };
  const body = JSON.stringify(payload);
  const controller = catalogEvent ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 15_000) : null;
  let response: Response;
  let text: string;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-modrator-signature": `sha256=${await hmacSha256Hex(secret, body)}`,
        "idempotency-key": event.idempotency_key,
      },
      body,
      ...(controller ? { signal: controller.signal } : {}),
    });
    text = await response.text();
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  if (catalogEvent && new TextEncoder().encode(text).byteLength > 1_048_576) {
    throw new Error(`modrator_http_${response.status}_ack_too_large`);
  }
  let acknowledgement: any = null;
  try {
    acknowledgement = text ? JSON.parse(text) : null;
  } catch {
    /* invalid/non-JSON acknowledgement */
  }
  if (catalogEvent) {
    if (isCatalogAckAccepted(response.status, acknowledgement)) return;
    const rawReason =
      typeof acknowledgement?.reason === "string"
        ? acknowledgement.reason
        : typeof acknowledgement?.error === "string"
          ? acknowledgement.error
          : "invalid_ack";
    const reason = /^[a-zA-Z0-9:-]{1,80}$/.test(rawReason) ? rawReason : "remote_rejected";
    throw new Error(`modrator_http_${response.status}_${reason}`);
  }
  // Preserve the pre-existing order-event endpoint, body, and acknowledgement behavior.
  if (!response.ok) throw new Error(`modrator_http_${response.status}`);
}

export async function dispatchModratorOutbox(userId?: string, limit = 50) {
  const db = supabaseAdmin as any;
  const secret = await requiredOAuthVaultSecret("MODRATOR_WEBHOOK_SECRET");
  const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 50;
  const { data: events, error } = await db.rpc("claim_modrator_outbox_events", {
    p_user_id: userId ?? null,
    p_limit: safeLimit,
  });
  if (error) throw new Error("modrator_outbox_claim_failed");
  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const event of events ?? []) {
    const attempts = Number(event.attempts ?? 0);
    try {
      const endpoint = safeWebhookUrl(
        await requiredOAuthVaultSecret(endpointSecretName(event.event_type)),
      );
      if (isCatalogEvent(event.event_type)) {
        const installations = await activeInstallations(event.user_id ?? null);
        if (!installations.length) throw new Error("no_active_modrator_installation");
        const deliveryErrors: string[] = [];
        for (const installation of installations) {
          try {
            await deliverEvent(endpoint, secret, event, installation.installation_id);
          } catch (deliveryError) {
            deliveryErrors.push(safeFailureMessage(deliveryError));
          }
        }
        if (deliveryErrors.length) throw new Error(deliveryErrors.join(";").slice(0, 900));
      } else {
        await deliverEvent(endpoint, secret, event);
      }

      const { data: finished, error: finishError } = await db
        .from("integration_outbox_events")
        .update({
          status: "delivered",
          delivered_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_error: null,
          claim_token: null,
        })
        .eq("id", event.id)
        .eq("status", "processing")
        .eq("claim_token", event.claim_token)
        .select("id")
        .maybeSingle();
      if (finishError) throw new Error("modrator_outbox_finish_failed");
      results.push({ id: event.id, status: finished ? "delivered" : "claim_lost" });
    } catch (error) {
      const message = safeFailureMessage(error);
      const catalogEvent = isCatalogEvent(event.event_type);
      const retryable = !catalogEvent || classifyCatalogFailure(error) === "retry";
      const attemptsRemain = !catalogEvent || attempts < MAX_CATALOG_DELIVERY_ATTEMPTS;
      const shouldRetry = retryable && attemptsRemain;
      const delay = catalogEvent ? catalogRetryDelayMs(attempts) : retryDelay(attempts);
      const storedError = catalogEvent
        ? shouldRetry
          ? message
          : `${retryable ? "retry_exhausted" : "permanent"}:${message}`
        : message;
      const { data: failed, error: failureWriteError } = await db
        .from("integration_outbox_events")
        .update({
          status: "failed",
          last_error: storedError.slice(0, 1000),
          next_attempt_at: shouldRetry
            ? new Date(Date.now() + delay).toISOString()
            : CATALOG_MANUAL_REQUEUE_AT,
          updated_at: new Date().toISOString(),
          claim_token: null,
        })
        .eq("id", event.id)
        .eq("status", "processing")
        .eq("claim_token", event.claim_token)
        .select("id")
        .maybeSingle();
      if (failureWriteError) {
        results.push({ id: event.id, status: "finish_failed", error: "outbox_state_write_failed" });
      } else if (!failed) {
        results.push({ id: event.id, status: "claim_lost" });
      } else {
        results.push({ id: event.id, status: "failed", error: storedError });
      }
    }
  }
  return { processed: results.length, results };
}
