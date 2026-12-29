/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getIntegrationSyncFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = context.supabase;
    const countOut = (status: string) =>
      db
        .from("integration_outbox_events")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .eq("provider", "modrator")
        .eq("status", status);
    const [
      pending,
      processing,
      delivered,
      failed,
      deadLetter,
      received,
      inboundFailed,
      outbound,
      inbound,
      installations,
      lastDelivered,
      oldestPending,
      oldestProcessing,
    ] = await Promise.all([
      countOut("pending"),
      countOut("processing"),
      countOut("delivered"),
      countOut("failed"),
      countOut("dead_letter"),
      db
        .from("integration_inbox_events")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .is("result->>error", null),
      db
        .from("integration_inbox_events")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .not("result->>error", "is", null),
      db
        .from("integration_outbox_events")
        .select("id,event_type,status,attempts,last_error,delivered_at,updated_at,next_attempt_at")
        .eq("user_id", context.userId)
        .eq("provider", "modrator")
        .order("updated_at", { ascending: false })
        .limit(50),
      db
        .from("integration_inbox_events")
        .select("id,event_type,result,updated_at")
        .eq("user_id", context.userId)
        .order("updated_at", { ascending: false })
        .limit(50),
      db
        .from("integration_installations")
        .select("installation_id,status,environment,scopes,updated_at,integration_apps!inner(slug,is_active)")
        .eq("user_id", context.userId)
        .eq("environment", "live")
        .eq("integration_apps.slug", "modrator")
        .eq("integration_apps.is_active", true)
        .order("updated_at", { ascending: false })
        .limit(50),
      db
        .from("integration_outbox_events")
        .select("delivered_at")
        .eq("user_id", context.userId)
        .eq("provider", "modrator")
        .eq("status", "delivered")
        .order("delivered_at", { ascending: false })
        .limit(1),
      db
        .from("integration_outbox_events")
        .select("created_at")
        .eq("user_id", context.userId)
        .eq("provider", "modrator")
        .eq("status", "pending")
        .order("created_at", { ascending: true })
        .limit(1),
      db
        .from("integration_outbox_events")
        .select("updated_at")
        .eq("user_id", context.userId)
        .eq("provider", "modrator")
        .eq("status", "processing")
        .order("updated_at", { ascending: true })
        .limit(1),
    ]);
    if (
      [
        pending,
        processing,
        delivered,
        failed,
        deadLetter,
        received,
        inboundFailed,
        outbound,
        inbound,
        installations,
        lastDelivered,
        oldestPending,
        oldestProcessing,
      ].some((r) => r.error)
    )
      throw new Error("sync_status_unavailable");
    const entries = [
      ...(outbound.data ?? []).map((r) => ({
        id: r.id,
        direction: "outbound",
        event: r.event_type,
        status: r.status,
        attempts: r.attempts,
        date: r.updated_at,
        error: r.last_error ? "delivery_failed" : null,
        reason: null as string | null,
        retryAt: r.next_attempt_at,
      })),
      ...(inbound.data ?? []).map((r) => {
        const result = r.result as Record<string, unknown> | null;
        return {
          id: r.id,
          direction: "inbound",
          event: r.event_type,
          status: result?.["error"]
            ? "failed"
            : result?.["reason"] || result?.["warning"]
              ? "ignored"
              : "delivered",
          attempts: null,
          date: r.updated_at,
          error: result?.["error"] ? "receipt_failed" : null,
          reason:
            typeof result?.["reason"] === "string"
              ? result["reason"]
              : typeof result?.["warning"] === "string"
                ? result["warning"]
                : null,
          retryAt: null,
        };
      }),
    ]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 50);
    return {
      counts: {
        pending: pending.count ?? 0,
        processing: processing.count ?? 0,
        delivered: delivered.count ?? 0,
        failed: failed.count ?? 0,
        deadLetter: deadLetter.count ?? 0,
        received: received.count ?? 0,
        inboundFailed: inboundFailed.count ?? 0,
      },
      installations: installations.data ?? [],
      entries,
      oldestPendingAt: oldestPending.data?.[0]?.created_at ?? null,
      oldestProcessingAt: oldestProcessing.data?.[0]?.updated_at ?? null,
      lastSent: lastDelivered.data?.[0]?.delivered_at ?? null,
      lastReceived: inbound.data?.[0]?.updated_at ?? null,
    };
  });

export const retryModratorOutboxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { dispatchModratorOutbox } = await import("./modrator-dispatcher.server");
    const db = supabaseAdmin as any;
    const { data: resetCount, error } = await db.rpc("retry_modrator_outbox_events", {
      p_user_id: context.userId,
    });
    if (error) throw new Error("retry_outbox_failed");
    const dispatched = await dispatchModratorOutbox(context.userId, 50);
    return {
      reset: Number(resetCount ?? 0),
      processed: dispatched.processed,
      delivered: dispatched.delivered,
      failed: dispatched.failed,
      deadLetter: dispatched.deadLetter,
    };
  });

/**
 * Generic (non-Modrator) partner integration sync overview for the current
 * user only, read under RLS via `context.supabase`:
 * - installations of every app except `modrator` (joined with the app row)
 * - per-app outbox counters grouped by `app_slug`
 * - the latest 50 non-Modrator outbox events
 */
export const getPartnerIntegrationsSyncFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = context.supabase as any;
    const PARTNER_STATUSES = ["pending", "processing", "delivered", "failed", "dead_letter"] as const;
    const countByStatus = (status: string) =>
      db
        .from("integration_outbox_events")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .neq("app_slug", "modrator")
        .eq("status", status);
    const installationsQuery = () =>
      db
        .from("integration_installations")
        .select(
          "installation_id, environment, status, scopes, created_at, updated_at, integration_apps(slug, name, is_active)",
        )
        .eq("user_id", context.userId)
        .order("updated_at", { ascending: false })
        .limit(50);
    const recentQuery = () =>
      db
        .from("integration_outbox_events")
        .select(
          "id,app_slug,event_type,status,attempts,last_error,delivered_at,updated_at,next_attempt_at,installation_id,environment",
        )
        .eq("user_id", context.userId)
        .neq("app_slug", "modrator")
        .order("updated_at", { ascending: false })
        .limit(50);
    const [pending, processing, delivered, failed, deadLetter, installations, recent] =
      await Promise.all([
        countByStatus("pending"),
        countByStatus("processing"),
        countByStatus("delivered"),
        countByStatus("failed"),
        countByStatus("dead_letter"),
        installationsQuery(),
        recentQuery(),
      ]);
    if (
      [pending, processing, delivered, failed, deadLetter, installations, recent].some(
        (r) => r.error,
      )
    )
      throw new Error("partner_sync_status_unavailable");

    const partnerInstallations = ((installations.data ?? []) as any[]).filter(
      (r) => r?.integration_apps?.slug && r.integration_apps.slug !== "modrator",
    );
    // Exact per-app counters (NOT derived from the latest-50 recent rows):
    // one exact head-count per installed app × status, so older failed /
    // dead-letter events beyond the recent window still surface the retry UI.
    const partnerSlugs = [...new Set(partnerInstallations.map((r) => String(r.integration_apps.slug)))];
    const countsByApp: Record<
      string,
      { pending: number; processing: number; delivered: number; failed: number; deadLetter: number }
    > = {};
    for (const slug of partnerSlugs) {
      countsByApp[slug] = { pending: 0, processing: 0, delivered: 0, failed: 0, deadLetter: 0 };
    }
    if (partnerSlugs.length > 0) {
      const countQueries = partnerSlugs.flatMap((slug) =>
        PARTNER_STATUSES.map((status) => ({
          slug,
          status,
          promise: db
            .from("integration_outbox_events")
            .select("id", { count: "exact", head: true })
            .eq("user_id", context.userId)
            .eq("app_slug", slug)
            .eq("status", status),
        })),
      );
      const countResults = await Promise.all(countQueries.map((q) => q.promise));
      if (countResults.some((r) => r.error)) throw new Error("partner_sync_status_unavailable");
      countQueries.forEach((q, i) => {
        const bucket = countsByApp[q.slug];
        if (!bucket) return;
        const count = countResults[i]?.count ?? 0;
        if (q.status === "pending") bucket.pending = count;
        else if (q.status === "processing") bucket.processing = count;
        else if (q.status === "delivered") bucket.delivered = count;
        else if (q.status === "failed") bucket.failed = count;
        else if (q.status === "dead_letter") bucket.deadLetter = count;
      });
    }

    return {
      counts: {
        pending: pending.count ?? 0,
        processing: processing.count ?? 0,
        delivered: delivered.count ?? 0,
        failed: failed.count ?? 0,
        deadLetter: deadLetter.count ?? 0,
      },
      countsByApp,
      installations: partnerInstallations.map((r: any) => ({
        installation_id: r.installation_id,
        environment: r.environment,
        status: r.status,
        scopes: r.scopes ?? [],
        created_at: r.created_at,
        updated_at: r.updated_at,
        app_slug: r.integration_apps.slug,
        app_name: r.integration_apps.name ?? null,
        app_is_active: r.integration_apps.is_active ?? null,
      })),
      entries: (recent.data ?? []).map((r: any) => ({
        id: r.id,
        app_slug: r.app_slug,
        event: r.event_type,
        status: r.status,
        attempts: r.attempts,
        date: r.updated_at,
        error: r.last_error ? "delivery_failed" : null,
        retryAt: r.next_attempt_at,
        installation_id: r.installation_id,
        environment: r.environment,
      })),
    };
  });

export const retryIntegrationOutboxSchema = z.object({
  appSlug: z
    .string()
    .regex(/^[a-z0-9_-]+$/)
    .refine((v) => v !== "modrator"),
});

/**
 * Reset this user's failed/dead-letter events for ONE non-Modrator app back
 * to pending (generic UPDATE — never the Modrator-only
 * `retry_modrator_outbox_events` RPC), then dispatch immediately.
 */
export const retryIntegrationOutboxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => retryIntegrationOutboxSchema.parse(input))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { dispatchIntegrationOutboxEvents } = await import("./integration-dispatcher.server");
    const db = supabaseAdmin as any;
    const now = new Date().toISOString();
    const { data: resetRows, error } = await db
      .from("integration_outbox_events")
      .update({
        status: "pending",
        attempts: 0,
        next_attempt_at: now,
        claim_token: null,
        last_error: null,
        updated_at: now,
      })
      .eq("user_id", context.userId)
      .eq("app_slug", data.appSlug)
      .in("status", ["failed", "dead_letter"])
      .select("id");
    if (error) throw new Error("retry_integration_outbox_failed");
    const dispatched = await dispatchIntegrationOutboxEvents({
      appSlug: data.appSlug,
      userId: context.userId,
      limit: 50,
    });
    return {
      appSlug: data.appSlug,
      reset: (resetRows ?? []).length,
      claimed: dispatched.claimed,
      delivered: dispatched.delivered,
      failed: dispatched.failed,
      deadLetter: dispatched.deadLetter,
    };
  });
