/* eslint-disable @typescript-eslint/no-explicit-any */
export type AdminDb = any;

export async function getAdminDb(): Promise<AdminDb> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

export async function ensureUserWorkspace(
  db: AdminDb,
  userId: string,
): Promise<{ id: string; owner_user_id: string }> {
  const { data: inserted, error: insertError } = await db
    .from("api_workspaces")
    .upsert({ owner_user_id: userId }, { onConflict: "owner_user_id", ignoreDuplicates: true })
    .select("id, owner_user_id")
    .maybeSingle();
  if (inserted) return inserted;
  if (insertError && insertError.code !== "PGRST116") throw insertError;
  const result = await db
    .from("api_workspaces")
    .select("id, owner_user_id")
    .eq("owner_user_id", userId)
    .single();
  if (result.error) throw result.error;
  return result.data;
}

export async function logOAuthAuditEvent(
  db: AdminDb,
  params: {
    workspaceId: string;
    ownerUserId: string;
    actorUserId?: string | null;
    appId: string;
    direction: "inbound" | "outbound";
    eventType: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await db.from("oauth_audit_events").insert({
      workspace_id: params.workspaceId,
      owner_user_id: params.ownerUserId,
      actor_user_id: params.actorUserId ?? null,
      app_id: params.appId,
      direction: params.direction,
      event_type: params.eventType,
      metadata: params.metadata ?? {},
    });
  } catch {
    // Never fail an OAuth transaction due to audit write failure
  }
}
