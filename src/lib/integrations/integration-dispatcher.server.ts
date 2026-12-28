/**
 * Generic integration outbox dispatcher (Phase 4).
 *
 * Sends `integration_outbox_events` rows for ANY app (Modrator, Kassebni, ...)
 * using `claim_integration_outbox_events`. Signing secret/header names come
 * from `integration_apps` (`webhook_secret_name`, `signature_header`) — no
 * hardcoded app names. Retry policy is identical to the Modrator dispatcher:
 * MAX_OUTBOX_ATTEMPTS = 8, backoff 60s -> 5m -> 15m, 8000ms timeout,
 * `redirect: "error"`, permanent errors (400/401/403/404/422 + reference/
 * environment/linkage errors) go straight to `dead_letter`.
 *
 * The legacy `modrator-dispatcher.server.ts` keeps its exact behavior.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { optionalOAuthVaultSecret } from "@/lib/oauth/vault.server";
import { hmacSha256Hex } from "./modrator-delivery-contract";

export const MAX_OUTBOX_ATTEMPTS = 8;
export const OUTBOX_HTTP_TIMEOUT_MS = 8000;

const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 422]);
const PERMANENT_ERROR_PATTERNS = [
  "environment_mismatch",
  "product_mapping_not_found",
  "installation_mismatch",
  "invalid_commission_transition",
  "idempotency_payload_conflict",
  "stale_event",
  "stale_version",
];

export function nextAttemptDelay(attempts: number): string {
  // attempts is the NEW attempts count after this failure (already incremented by claim).
  if (attempts <= 1) return "60 seconds";
  if (attempts <= 3) return "5 minutes";
  return "15 minutes";
}

export function isPermanentOutboxError(status: number | null, message: string): boolean {
  if (status !== null && PERMANENT_STATUSES.has(status)) return true;
  const lower = message.toLowerCase();
  return PERMANENT_ERROR_PATTERNS.some((p) => lower.includes(p));
}

type ClaimedEvent = {
  id: string;
  user_id: string | null;
  event_type: string;
  aggregate_id: string | null;
  aggregate_type: string | null;
  app_slug: string;
  installation_id: string | null;
  environment: string;
  idempotency_key: string;
  payload: unknown;
  attempts: number;
  status: string;
  claim_token: string;
};

type AppRow = {
  slug: string;
  webhook_secret_name: string | null;
  origin_secret_name: string | null;
  signature_header: string;
};

async function resolveWebhookTarget(appSlug: string): Promise<{
  app: AppRow;
  url: string | null;
  secret: string | null;
} | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabaseAdmin as any)
    .from("integration_apps")
    .select("slug, webhook_secret_name, origin_secret_name, signature_header")
    .eq("slug", appSlug)
    .maybeSingle();
  if (!data) return null;
  const app = data as AppRow;

  let secret: string | null = null;
  if (app.webhook_secret_name) {
    secret = (await optionalOAuthVaultSecret(app.webhook_secret_name)) ?? null;
  }

  let url: string | null = null;
  const explicitUrlName = `${appSlug.toUpperCase()}_WEBHOOK_URL`;
  const explicit = await optionalOAuthVaultSecret(explicitUrlName);
  if (explicit) {
    url = explicit;
  } else if (app.origin_secret_name) {
    const origin = await optionalOAuthVaultSecret(app.origin_secret_name);
    if (origin) {
      const base = origin.replace(/\/+$/, "");
      url =
        appSlug === "modrator"
          ? `${base}/api/public/integrations/dafter/webhook`
          : `${base}/api/public/integrations/v1/webhook`;
    }
  }

  return { app, url, secret };
}

export async function dispatchIntegrationOutboxEvents(input: {
  appSlug: string;
  userId?: string | null;
  limit?: number;
}): Promise<{ claimed: number; delivered: number; failed: number; deadLetter: number }> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseAdmin as any).rpc("claim_integration_outbox_events", {
    p_app_slug: input.appSlug,
    p_user_id: input.userId ?? null,
    p_limit: limit,
  });
  if (error) throw new Error(`claim_integration_outbox_failed:${input.appSlug}`);

  const events = (data ?? []) as ClaimedEvent[];
  const result = { claimed: events.length, delivered: 0, failed: 0, deadLetter: 0 };
  if (events.length === 0) return result;

  const target = await resolveWebhookTarget(input.appSlug);

  for (const event of events) {
    const body = JSON.stringify(event.payload ?? {});
    const timestamp = new Date().toISOString();

    const markDelivered = async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabaseAdmin as any)
        .from("integration_outbox_events")
        .update({
          status: "delivered",
          delivered_at: timestamp,
          last_error: null,
          claim_token: null,
          updated_at: timestamp,
        })
        .eq("id", event.id)
        .eq("claim_token", event.claim_token);
    };

    const markFailed = async (message: string, permanent: boolean) => {
      const exhausted = event.attempts >= MAX_OUTBOX_ATTEMPTS;
      const toDeadLetter = permanent || exhausted;
      if (toDeadLetter) {
        await supabaseAdmin
          .from("integration_outbox_events")
          .update({
            status: "dead_letter",
            last_error: message.slice(0, 2000),
            claim_token: null,
            updated_at: timestamp,
          })
          .eq("id", event.id)
          .eq("claim_token", event.claim_token);
        result.deadLetter += 1;
      } else {
        // Generic retry transition only: mark this event failed with the
        // backoff below. The legacy `retry_modrator_outbox_events` RPC
        // (Modrator-only, resets attempts) must never be invoked from the
        // generic dispatcher, so Kassebni (or any other app) events stay
        // fully separated from Modrator.
        await supabaseAdmin
          .from("integration_outbox_events")
          .update({
            status: "failed",
            last_error: message.slice(0, 2000),
            claim_token: null,
            next_attempt_at: new Date(
              Date.now() +
                (event.attempts <= 1 ? 60_000 : event.attempts <= 3 ? 5 * 60_000 : 15 * 60_000),
            ).toISOString(),
            updated_at: timestamp,
          })
          .eq("id", event.id)
          .eq("claim_token", event.claim_token);
        result.failed += 1;
      }
    };

    try {
      if (!target?.url) {
        await markFailed("webhook_url_not_configured", true);
        continue;
      }

      // Kassebni rejects unsigned deliveries. A missing Vault secret is a
      // temporary configuration/read failure, so leave the event retryable
      // instead of ever sending an unsigned request.
      if (event.app_slug === "kassebni" && !target.secret) {
        await markFailed("webhook_secret_unavailable", false);
        continue;
      }

      const headers: Record<string, string> = {
        "content-type": "application/json",
        "idempotency-key": event.idempotency_key,
        "x-dafter-installation-id": event.installation_id ?? "",
        "x-integration-app": event.app_slug,
        "x-integration-environment": event.environment,
        "x-event-id": event.id,
        "x-timestamp": timestamp,
      };

      if (target.secret) {
        const signature = await hmacSha256Hex(target.secret, body);
        headers[target.app.signature_header || "x-dafter-signature"] = `sha256=${signature}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OUTBOX_HTTP_TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetch(target.url, {
          method: "POST",
          headers,
          body,
          redirect: "error",
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.ok) {
        await markDelivered();
        result.delivered += 1;
      } else {
        const text = await response.text().catch(() => "");
        await markFailed(
          `http_${response.status}:${text.slice(0, 500)}`,
          isPermanentOutboxError(response.status, text),
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "dispatch_failed";
      await markFailed(message, isPermanentOutboxError(null, message));
    }
  }

  return result;
}

export async function dispatchAllIntegrationOutboxEvents(input?: {
  userId?: string | null;
  limit?: number;
}): Promise<Record<string, { claimed: number; delivered: number; failed: number; deadLetter: number }>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabaseAdmin as any)
    .from("integration_apps")
    .select("slug")
    .eq("is_active", true);
  const apps = (data ?? []) as Array<{ slug: string }>;
  const out: Record<string, { claimed: number; delivered: number; failed: number; deadLetter: number }> = {};
  for (const app of apps) {
    out[app.slug] = await dispatchIntegrationOutboxEvents({
      appSlug: app.slug,
      userId: input?.userId ?? null,
      ...(input?.limit !== undefined ? { limit: input.limit } : {}),
    });
  }
  return out;
}
