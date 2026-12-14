/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { optionalOAuthVaultSecret, requiredOAuthVaultSecret } from "@/lib/oauth/vault.server";
import {
  buildCatalogEnvelope,
  hmacSha256Hex,
  isCatalogAckAccepted,
} from "./modrator-delivery-contract";
import { applyDafterShipping } from "./order-shipping";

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
const DERIVED_PATHS: Record<string, string> = {
  MODRATOR_WEBHOOK_URL: "/api/public/integrations/dafter/webhook",
  MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL: "/api/public/integrations/dafter/delivery-catalog-webhook",
};
// Explicit URL secret wins; otherwise derive it from MODRATOR_APP_ORIGIN so no manual setup is needed.
async function resolveEndpointUrl(eventType: string) {
  const name = endpointSecretName(eventType);
  const explicit = await optionalOAuthVaultSecret(name);
  if (explicit) return explicit;
  const origin =
    (await optionalOAuthVaultSecret("MODRATOR_APP_ORIGIN")) ?? "https://modrator.vercel.app";
  return new URL(DERIVED_PATHS[name]!, origin).toString();
}
function isCatalogEvent(eventType: string) {
  return eventType === "governorate.upsert" || eventType === "delivery_zone.upsert";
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

export async function buildModratorWebhookHeaders(input: {
  secret: string;
  body: string;
  idempotencyKey: string;
  installationId?: string;
}): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-modrator-signature": `sha256=${await hmacSha256Hex(input.secret, input.body)}`,
    "idempotency-key": input.idempotencyKey,
  };
  if (input.installationId) headers["x-dafter-installation-id"] = input.installationId;
  return headers;
}

async function deliverEvent(endpoint: string, secret: string, event: any, installationId?: string) {
  const payload = isCatalogEvent(event.event_type)
    ? buildCatalogEnvelope({
        payload: event.payload,
        eventType: event.event_type,
        eventId: event.id,
        idempotencyKey: event.idempotency_key,
        installationId: installationId ?? (() => { throw new Error("installation_id_required"); })(),
      })
    : {
        ...event.payload,
        event_type: event.event_type,
        event_id: event.id,
        idempotency_key: event.idempotency_key,
      };
  const body = JSON.stringify(payload);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: await buildModratorWebhookHeaders({
      secret,
      body,
      idempotencyKey: event.idempotency_key,
      ...(installationId ? { installationId } : {}),
    }),
    body,
  });
  const text = await response.text();
  let acknowledgement: any = null;
  try {
    acknowledgement = text ? JSON.parse(text) : null;
  } catch {
    /* invalid/non-JSON acknowledgement */
  }
  if (isCatalogEvent(event.event_type)) {
    if (isCatalogAckAccepted(response.status, acknowledgement)) return;
    {
      const reason =
        typeof acknowledgement?.reason === "string"
          ? acknowledgement.reason
          : typeof acknowledgement?.error === "string"
            ? acknowledgement.error
            : "invalid_ack";
      throw new Error(`modrator_http_${response.status}_${reason}`);
    }
    return;
  }
  if (!response.ok) throw new Error(`modrator_http_${response.status}`);
}

export function getModratorOrderReference(event: any) {
  if (typeof event.aggregate_id === "string" && event.aggregate_id) {
    return { column: "id" as const, value: event.aggregate_id };
  }
  const modratorOrderId = event.payload?.modrator_order_id;
  if (typeof modratorOrderId === "string" && modratorOrderId) {
    return { column: "modrator_order_id" as const, value: modratorOrderId };
  }
  throw new Error("order_reference_required");
}

export async function dispatchModratorOutbox(userId?: string, limit = 50) {
  const db = supabaseAdmin as any;
  const secret = await requiredOAuthVaultSecret("MODRATOR_WEBHOOK_SECRET");
  const { data: events, error } = await db.rpc("claim_modrator_outbox_events", {
    p_user_id: userId ?? null,
    p_limit: limit,
  });
  if (error) throw error;
  const results: Array<{ id: string; status: string; error?: string }> = [];
  for (const event of events ?? []) {
    const attempts = Number(event.attempts ?? 1);
    try {
      const endpoint = safeWebhookUrl(
        await resolveEndpointUrl(event.event_type),
      );
      if (isCatalogEvent(event.event_type)) {
        const installations = await activeInstallations(event.user_id ?? null);
        if (!installations.length) throw new Error("no_active_modrator_installation");
        const deliveryErrors: string[] = [];
        for (const installation of installations) {
          try {
            await deliverEvent(endpoint, secret, event, installation.installation_id);
          } catch (error) {
            deliveryErrors.push(error instanceof Error ? error.message : "dispatch_failed");
          }
        }
        if (deliveryErrors.length) throw new Error(deliveryErrors.join("; ").slice(0, 900));
      } else {
        const orderReference = getModratorOrderReference(event);
        const { data: order, error: orderError } = await db.from("orders")
          .select("shipping_cost,shipping_cost_confirmed,metadata")
          .eq(orderReference.column, orderReference.value).eq("user_id", event.user_id).maybeSingle();
        if (orderError || !order) throw new Error("order_shipping_lookup_failed");
        const installationId = order.metadata?.installation_id;
        if (!installationId) throw new Error("order_installation_binding_required");
        await deliverEvent(endpoint, secret, { ...event, payload: applyDafterShipping(event.payload, order.shipping_cost_confirmed === true, Number(order.shipping_cost)) }, installationId);
      }
      await db
        .from("integration_outbox_events")
        .update({
          status: "delivered",
          delivered_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", event.id)
        .eq("claim_token", event.claim_token);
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
        .eq("id", event.id)
        .eq("claim_token", event.claim_token);
      results.push({ id: event.id, status: "failed", error: message });
    }
  }
  return { processed: results.length, results };
}

const DEFAULT_DISPATCH_BUDGET_MS = 1500;

/**
 * Deliver queued events without ever letting Modrator decide how long our own
 * operation takes: a Modrator outage only costs the time budget, never a failure.
 */
export async function dispatchModratorOutboxBounded(
  userId: string,
  limit = 10,
  budgetMs = DEFAULT_DISPATCH_BUDGET_MS,
) {
  try {
    await Promise.race([
      dispatchModratorOutbox(userId, limit),
      new Promise((resolve) => setTimeout(resolve, budgetMs)),
    ]);
  } catch {
    /* the outbox retry schedule covers what this attempt could not deliver */
  }
}
