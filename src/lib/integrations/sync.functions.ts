/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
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
        .from("dafter_modrator_installations")
        .select("installation_id,status,updated_at")
        .eq("user_id", context.userId)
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
