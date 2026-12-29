/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { optionalOAuthVaultSecret, requiredOAuthVaultSecret } from "@/lib/oauth/vault.server";
import {
  buildCatalogEnvelope,
  hmacSha256Hex,
  isCatalogAckAccepted,
} from "./modrator-delivery-contract";
import { applyDafterShipping } from "./order-shipping";

export const MAX_OUTBOX_ATTEMPTS = 8;

function retryDelay(attempt: number) {
  if (attempt <= 1) return 60_000;
  if (attempt === 2) return 5 * 60_000;
  return 15 * 60_000;
}

export function isPermanentOutboxError(message: string): boolean {
  if (/^modrator_http_(400|401|403|404|422)(?:_|$)/.test(message)) return true;
  return [
    "order_reference_required",
    "order_shipping_lookup_failed",
    "order_installation_binding_required",
    "no_active_modrator_installation",
    "modrator_webhook_url_invalid",
    "unsupported_modrator_event_type",
    "catalog_version_out_of_integer_range",
    "catalog_governorate_version_out_of_integer_range",
    "installation_id_required",
  ].includes(message);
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
    .from("integration_installations")
    .select("installation_id,user_id,client_id,integration_apps!inner(slug,is_active)")
    .eq("status", "active")
    .eq("environment", "live")
    .eq("integration_apps.slug", "modrator")
    .eq("integration_apps.is_active", true);
  if (userId) query = query.eq("user_id", userId);
  const { data: installations, error } = await query.order("created_at").limit(500);
  if (error) throw new Error("modrator_installations_lookup_failed");
  const rows = installations ?? [];
  const clientIds = [...new Set(rows.map((row: any) => row.client_id))];
  const installationIds = [...new Set(rows.map((row: any) => row.installation_id))];
  if (!clientIds.length || !installationIds.length) return [];

  const [{ data: clients, error: clientError }, { data: tokens, error: tokenError }] =
    await Promise.all([
      db
        .from("oauth_server_clients")
        .select("id")
        .in("id", clientIds)
        .eq("name", "Modrator")
        .eq("is_active", true),
      db
        .from("oauth_server_tokens")
        .select("client_id,user_id,installation_id")
        .in("installation_id", installationIds)
        .in("client_id", clientIds)
        .contains("scopes", ["delivery_catalog:read"])
        .is("revoked_at", null)
        .gt("refresh_expires_at", new Date().toISOString()),
    ]);
  if (clientError) throw new Error("modrator_installation_client_lookup_failed");
  if (tokenError) throw new Error("modrator_installation_token_lookup_failed");
  const activeClientIds = new Set((clients ?? []).map((client: any) => client.id));
  const activeKeys = new Set(
    (tokens ?? [])
      .filter((token: any) => activeClientIds.has(token.client_id))
      .map((token: any) => `${token.client_id}:${token.user_id}:${token.installation_id}`),
  );
  return rows.filter((row: any) =>
    activeKeys.has(`${row.client_id}:${row.user_id}:${row.installation_id}`),
  );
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
        installationId:
          installationId ??
          (() => {
            throw new Error("installation_id_required");
          })(),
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
    signal: AbortSignal.timeout(8_000),
    redirect: "error",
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
    const reason =
      typeof acknowledgement?.reason === "string"
        ? acknowledgement.reason
        : typeof acknowledgement?.error === "string"
          ? acknowledgement.error
          : "invalid_ack";
    throw new Error(`modrator_http_${response.status}_${reason}`);
  }
  if (!response.ok) throw new Error(`modrator_http_${response.status}`);
}

export function getModratorOrderReference(event: any) {
  if (typeof event.aggregate_id === "string" && event.aggregate_id)
    return { column: "id" as const, value: event.aggregate_id };
  const modratorOrderId = event.payload?.modrator_order_id;
  if (typeof modratorOrderId === "string" && modratorOrderId)
    return { column: "modrator_order_id" as const, value: modratorOrderId };
  throw new Error("order_reference_required");
}

async function updateOrderDispatchState(
  db: any,
  event: any,
  reference: ReturnType<typeof getModratorOrderReference>,
  status: "update_succeeded" | "update_failed",
  now: string,
) {
  try {
    await db
      .from("orders")
      .update({ dispatch_status: status, dispatch_app: "Modrator", dispatch_at: now })
      .eq(reference.column, reference.value)
      .eq("user_id", event.user_id);
  } catch {
    // Status tracking is best-effort and must not block the outbox lifecycle.
  }
}

async function dispatchOne(db: any, secret: string, event: any) {
  const attempts = Number(event.attempts ?? 1);
  let orderReference: ReturnType<typeof getModratorOrderReference> | null = null;
  try {
    const endpoint = safeWebhookUrl(await resolveEndpointUrl(event.event_type));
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
      orderReference = getModratorOrderReference(event);
      const { data: order, error: orderError } = await db
        .from("orders")
        .select("shipping_cost,shipping_cost_confirmed,metadata")
        .eq(orderReference.column, orderReference.value)
        .eq("user_id", event.user_id)
        .maybeSingle();
      if (orderError || !order) throw new Error("order_shipping_lookup_failed");
      const installationId = order.metadata?.installation_id;
      if (!installationId) throw new Error("order_installation_binding_required");
      await deliverEvent(
        endpoint,
        secret,
        {
          ...event,
          payload: applyDafterShipping(
            event.payload,
            order.shipping_cost_confirmed === true,
            Number(order.shipping_cost),
          ),
        },
        installationId,
      );
    }
    const now = new Date().toISOString();
    if (orderReference)
      await updateOrderDispatchState(db, event, orderReference, "update_succeeded", now);
    await db
      .from("integration_outbox_events")
      .update({
        status: "delivered",
        delivered_at: now,
        updated_at: now,
        last_error: null,
        claim_token: null,
      })
      .eq("id", event.id)
      .eq("claim_token", event.claim_token);
    return { id: event.id, status: "delivered" as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "dispatch_failed";
    const now = new Date().toISOString();
    if (!isCatalogEvent(event.event_type)) {
      try {
        orderReference ??= getModratorOrderReference(event);
        await updateOrderDispatchState(db, event, orderReference, "update_failed", now);
      } catch {
        // Keep the outbox failure/dead-letter transition independent of order lookup/update errors.
      }
    }
    const deadLetter = isPermanentOutboxError(message) || attempts >= MAX_OUTBOX_ATTEMPTS;
    await db
      .from("integration_outbox_events")
      .update(
        deadLetter
          ? {
              status: "dead_letter",
              last_error: message.slice(0, 1000),
              updated_at: now,
              claim_token: null,
            }
          : {
              status: "failed",
              last_error: message.slice(0, 1000),
              next_attempt_at: new Date(Date.now() + retryDelay(attempts)).toISOString(),
              updated_at: now,
              claim_token: null,
            },
      )
      .eq("id", event.id)
      .eq("claim_token", event.claim_token);
    return {
      id: event.id,
      status: deadLetter ? ("dead_letter" as const) : ("failed" as const),
      error: message,
    };
  }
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
  const claimed = events ?? [];
  for (let index = 0; index < claimed.length; index += 5) {
    const batch = await Promise.all(
      claimed.slice(index, index + 5).map((event: any) => dispatchOne(db, secret, event)),
    );
    results.push(...batch);
  }
  return {
    processed: results.length,
    delivered: results.filter((result) => result.status === "delivered").length,
    failed: results.filter((result) => result.status === "failed").length,
    deadLetter: results.filter((result) => result.status === "dead_letter").length,
    results,
  };
}

export const DEFAULT_DISPATCH_BUDGET_MS = 1500;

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
  } catch (error) {
    console.warn("[modrator-dispatch] bounded dispatch did not complete", {
      userId,
      error: error instanceof Error ? error.message : "dispatch_failed",
    });
  }
}
