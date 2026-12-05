import { createFileRoute } from "@tanstack/react-router";
import { generateApiKey, normalizeApiScopes, sha256Hex } from "@/lib/api-security";
import type { ApiEnvironment } from "@/lib/api-security";
import {
  encryptWebhookSecret,
  generateWebhookSecret,
  validateWebhookUrl,
} from "@/lib/webhook-security";
/* eslint-disable @typescript-eslint/no-explicit-any */

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

type AccessBody = Record<string, unknown> & {
  action?: unknown;
  api_enabled?: unknown;
  endpoint_url?: unknown;
  environment?: unknown;
  events?: unknown;
  expires_at?: unknown;
  id?: unknown;
  is_active?: unknown;
  name?: unknown;
  scopes?: unknown;
  accepted_events?: unknown;
};

async function authenticated(request: Request) {
  const { requireApiSettingsUser } = await import("@/lib/api-user-auth.server");
  const auth = await requireApiSettingsUser(request);
  if (!auth)
    return {
      response: json({ error: { code: "unauthorized", message: "يجب تسجيل الدخول" } }, 401),
    };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // Auth was verified above. All service-role queries below include owner/workspace filters.
  return { userId: auth.userId, db: supabaseAdmin as any };
}

async function ensureWorkspace(db: any, userId: string) {
  const { data: inserted, error: insertError } = await db
    .from("api_workspaces")
    .upsert({ owner_user_id: userId }, { onConflict: "owner_user_id", ignoreDuplicates: true })
    .select("id, owner_user_id, api_enabled")
    .maybeSingle();
  if (inserted) return inserted;
  if (insertError && insertError.code !== "PGRST116") throw insertError;
  const result = await db
    .from("api_workspaces")
    .select("id, owner_user_id, api_enabled")
    .eq("owner_user_id", userId)
    .single();
  if (result.error) throw result.error;
  return result.data;
}

async function audit(
  workspaceId: string,
  ownerId: string,
  action: string,
  resourceId: string | null,
  metadata: Record<string, unknown>,
) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await (supabaseAdmin as any).from("api_audit_logs").insert({
      workspace_id: workspaceId,
      owner_user_id: ownerId,
      actor_user_id: ownerId,
      action,
      resource_type: "api",
      resource_id: resourceId,
      metadata,
    });
  } catch (error) {
    console.error(
      "[api-access] audit write failed",
      error instanceof Error ? error.message : "unknown",
    );
  }
}

async function getAccess(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data: keys, error } = await auth.db
      .from("api_keys")
      .select("id,name,environment,scopes,last_four,created_at,last_used_at,expires_at,revoked_at")
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    const { data: logs, error: logsError } = await auth.db
      .from("api_request_logs")
      .select("id,request_id,method,path,status_code,duration_ms,error_code,created_at")
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (logsError) throw logsError;
    const { data: webhooks, error: webhooksError } = await auth.db
      .from("api_webhooks")
      .select("id,name,endpoint_url,events,is_active,created_at,updated_at")
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (webhooksError) throw webhooksError;
    const { data: inboundIntegrations, error: inboundError } = await auth.db
      .from("api_inbound_integrations")
      .select(
        "id,name,provider,is_active,accepted_events,last_received_at,success_count,failure_count,created_at,updated_at",
      )
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .limit(1);
    if (inboundError) throw inboundError;
    const inboundIntegration = inboundIntegrations?.[0] ?? null;
    const { data: inboundEvents, error: inboundEventsError } = inboundIntegration
      ? await auth.db
          .from("api_inbound_events")
          .select(
            "id,provider_event_id,event_type,source_order_id,status,error_code,error_message,target_order_id,received_at,processed_at",
          )
          .eq("integration_id", inboundIntegration.id)
          .order("received_at", { ascending: false })
          .limit(50)
      : { data: [], error: null };
    if (inboundEventsError) throw inboundEventsError;
    const { data: deliveries, error: deliveriesError } = await auth.db
      .from("api_webhook_deliveries")
      .select(
        "id,webhook_id,event_type,state,attempt_count,last_status_code,last_error,next_attempt_at,created_at,completed_at",
      )
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (deliveriesError) throw deliveriesError;
    return json({
      data: {
        workspace_id: workspace.id,
        api_enabled: workspace.api_enabled,
        keys: keys ?? [],
        logs: logs ?? [],
        webhooks: webhooks ?? [],
        deliveries: deliveries ?? [],
        inbound_integration: inboundIntegration,
        inbound_events: inboundEvents ?? [],
      },
    });
  } catch (error) {
    console.error(
      "[api-access] settings read failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json(
      { error: { code: "settings_unavailable", message: "تعذر تحميل إعدادات API" } },
      503,
    );
  }
}

async function setApiEnabled(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.api_enabled !== "boolean")
      return json({ error: { code: "invalid_request", message: "قيمة التشغيل غير صالحة" } }, 400);
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data, error } = await auth.db
      .from("api_workspaces")
      .upsert(
        { id: workspace.id, owner_user_id: auth.userId, api_enabled: body.api_enabled },
        { onConflict: "owner_user_id" },
      )
      .select("id,api_enabled")
      .single();
    if (error) throw error;
    if (!data || data.api_enabled !== body.api_enabled)
      throw new Error("api_enabled_write_not_confirmed");
    await audit(
      workspace.id,
      auth.userId,
      body.api_enabled ? "api.enabled" : "api.disabled",
      workspace.id,
      {},
    );
    return json({ data: { workspace_id: data.id, api_enabled: data.api_enabled } });
  } catch (error) {
    console.error(
      "[api-access] settings update failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json({ error: { code: "settings_update_failed", message: "تعذر حفظ حالة API" } }, 503);
  }
}

async function createKey(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const environment = body?.environment;
  const expiresAt = body?.expires_at;
  if (!name || name.length > 80 || (environment !== "test" && environment !== "live")) {
    return json(
      { error: { code: "invalid_request", message: "أدخل اسمًا وبيئة صالحة للمفتاح" } },
      400,
    );
  }
  if (expiresAt !== undefined && expiresAt !== null && typeof expiresAt !== "string") {
    return json({ error: { code: "invalid_expiry", message: "تاريخ الانتهاء غير صالح" } }, 400);
  }
  let normalizedExpiresAt: string | null = null;
  if (typeof expiresAt === "string" && expiresAt.trim()) {
    const parsedExpiry = new Date(expiresAt);
    if (!Number.isFinite(parsedExpiry.getTime()) || parsedExpiry.getTime() <= Date.now()) {
      return json(
        { error: { code: "invalid_expiry", message: "يجب أن يكون تاريخ الانتهاء في المستقبل" } },
        400,
      );
    }
    normalizedExpiresAt = parsedExpiry.toISOString();
  }
  let scopes;
  try {
    scopes = normalizeApiScopes(body?.scopes);
    const supported = new Set([
      "orders.read",
      "orders.write",
      "products.read",
      "customers.read",
      "shipments.read",
      "inventory.read",
      "accounting.read",
    ]);
    if (scopes.some((scope) => !supported.has(scope))) throw new Error("unsupported_scope");
    if (scopes.length === 0) throw new Error("empty_scopes");
  } catch {
    return json(
      {
        error: {
          code: "invalid_scopes",
          message: "اختر صلاحية واحدة على الأقل، ولا تستخدم صلاحية غير معروفة",
        },
      },
      400,
    );
  }
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const key = await generateApiKey(environment as ApiEnvironment);
    const keyPrefix = key.slice(0, 16);
    const keyHash = await sha256Hex(key);
    const { data, error } = await auth.db
      .from("api_keys")
      .insert({
        workspace_id: workspace.id,
        owner_user_id: auth.userId,
        name,
        environment,
        key_prefix: keyPrefix,
        key_hash: keyHash,
        last_four: key.slice(-4),
        scopes,
        expires_at: normalizedExpiresAt,
      })
      .select("id,name,environment,scopes,last_four,created_at,expires_at")
      .single();
    if (error) throw error;
    await audit(workspace.id, auth.userId, "api_key.created", data.id, {
      name,
      environment,
      scopes,
    });
    // The secret is intentionally returned only in this create response.
    return json({ data: { key, metadata: data } }, 201);
  } catch (error) {
    console.error(
      "[api-access] key creation failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json({ error: { code: "key_creation_failed", message: "تعذر إنشاء المفتاح" } }, 503);
  }
}

async function rotateKey(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id)
    return json({ error: { code: "invalid_request", message: "معرّف المفتاح غير صالح" } }, 400);
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data: oldKey, error: lookupError } = await auth.db
      .from("api_keys")
      .select("id,name,environment,scopes,expires_at")
      .eq("id", id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .is("revoked_at", null)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!oldKey)
      return json({ error: { code: "not_found", message: "المفتاح غير موجود أو مبطل" } }, 404);
    const key = await generateApiKey(oldKey.environment as ApiEnvironment);
    const { data, error } = await auth.db
      .from("api_keys")
      .insert({
        workspace_id: workspace.id,
        owner_user_id: auth.userId,
        name: oldKey.name,
        environment: oldKey.environment,
        key_prefix: key.slice(0, 16),
        key_hash: await sha256Hex(key),
        last_four: key.slice(-4),
        scopes: oldKey.scopes,
        expires_at: oldKey.expires_at,
      })
      .select("id,name,environment,scopes,last_four,created_at,expires_at")
      .single();
    if (error) throw error;
    const { error: revokeError } = await auth.db
      .from("api_keys")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", oldKey.id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .is("revoked_at", null);
    if (revokeError) {
      await auth.db
        .from("api_keys")
        .delete()
        .eq("id", data.id)
        .eq("workspace_id", workspace.id)
        .eq("owner_user_id", auth.userId);
      throw revokeError;
    }
    await audit(workspace.id, auth.userId, "api_key.rotated", oldKey.id, {
      replacement_id: data.id,
      environment: oldKey.environment,
    });
    return json({ data: { key, metadata: data, replaced_key_id: oldKey.id } }, 201);
  } catch (error) {
    console.error(
      "[api-access] key rotation failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json({ error: { code: "key_rotation_failed", message: "تعذر تدوير المفتاح" } }, 503);
  }
}

async function revokeKey(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id)
    return json({ error: { code: "invalid_request", message: "معرّف المفتاح غير صالح" } }, 400);
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data, error } = await auth.db
      .from("api_keys")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .is("revoked_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return json({ error: { code: "not_found", message: "المفتاح غير موجود أو تم إبطاله" } }, 404);
    await audit(workspace.id, auth.userId, "api_key.revoked", id, {});
    return json({ data: { id, revoked: true } });
  } catch (error) {
    console.error(
      "[api-access] key revoke failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json({ error: { code: "revoke_failed", message: "تعذر إبطال المفتاح" } }, 503);
  }
}

const supportedWebhookEvents = ["order.created", "order.updated"] as const;

async function createWebhook(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const events = body?.events;
  if (
    !name ||
    name.length > 100 ||
    !Array.isArray(events) ||
    events.length < 1 ||
    events.some(
      (event) => !supportedWebhookEvents.includes(event as (typeof supportedWebhookEvents)[number]),
    )
  ) {
    return json(
      {
        error: { code: "invalid_webhook", message: "أدخل اسمًا واختر حدثًا مدعومًا واحدًا على الأقل" },
      },
      400,
    );
  }
  const encryptionKey = process.env["API_WEBHOOK_ENCRYPTION_KEY"];
  if (!encryptionKey)
    return json(
      {
        error: {
          code: "webhook_encryption_unconfigured",
          message: "إدارة Webhooks غير مهيأة: يلزم ضبط API_WEBHOOK_ENCRYPTION_KEY في بيئة الخادم",
        },
      },
      503,
    );
  let endpointUrl: string;
  try {
    endpointUrl = await validateWebhookUrl(
      typeof body?.endpoint_url === "string" ? body.endpoint_url : "",
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "invalid_webhook_url";
    return json(
      {
        error: {
          code,
          message:
            code === "webhook_https_required"
              ? "يجب أن يكون عنوان Webhook آمنًا عبر HTTPS ومن دون بيانات اعتماد داخل الرابط"
              : code === "webhook_private_host_blocked"
                ? "العنوان يشير إلى نطاق أو عنوان شبكة داخلية وغير مسموح به"
                : "تعذر التحقق من عنوان Webhook العام؛ تحقق من DNS وحاول مجددًا",
        },
      },
      400,
    );
  }
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const secret = generateWebhookSecret();
    const secretCiphertext = await encryptWebhookSecret(secret, encryptionKey);
    const { data: id, error } = await auth.db.rpc("dafter_api_create_webhook", {
      p_id: null,
      p_workspace_id: workspace.id,
      p_owner_user_id: auth.userId,
      p_name: name,
      p_endpoint_url: endpointUrl,
      p_events: [...new Set(events)] as string[],
      p_secret_ciphertext: secretCiphertext,
    });
    if (error || typeof id !== "string") throw new Error("webhook_creation_failed");
    await audit(workspace.id, auth.userId, "webhook.created", id, {
      name,
      events: [...new Set(events)],
      host: new URL(endpointUrl).hostname,
    });
    return json({ data: { id, secret } }, 201);
  } catch {
    return json({ error: { code: "webhook_creation_failed", message: "تعذر إنشاء Webhook" } }, 503);
  }
}

async function updateWebhook(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const action = typeof body?.action === "string" ? body.action : "";
  if (!id)
    return json({ error: { code: "invalid_request", message: "معرّف Webhook غير صالح" } }, 400);
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data: existing, error: lookupError } = await auth.db
      .from("api_webhooks")
      .select("id,name,endpoint_url,events,is_active")
      .eq("id", id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!existing) return json({ error: { code: "not_found", message: "Webhook غير موجود" } }, 404);

    if (action === "toggle_webhook") {
      if (typeof body?.is_active !== "boolean")
        return json({ error: { code: "invalid_request", message: "حالة Webhook غير صالحة" } }, 400);
      const { error } = await auth.db
        .from("api_webhooks")
        .update({ is_active: body.is_active })
        .eq("id", id)
        .eq("workspace_id", workspace.id)
        .eq("owner_user_id", auth.userId);
      if (error) throw error;
      await audit(
        workspace.id,
        auth.userId,
        body.is_active ? "webhook.enabled" : "webhook.disabled",
        id,
        {},
      );
      return json({ data: { id, is_active: body.is_active } });
    }

    if (action === "rotate_webhook_secret") {
      const encryptionKey = process.env["API_WEBHOOK_ENCRYPTION_KEY"];
      if (!encryptionKey)
        return json(
          {
            error: {
              code: "webhook_encryption_unconfigured",
              message: "مفتاح تشفير Webhooks غير مهيأ على الخادم",
            },
          },
          503,
        );
      const secret = generateWebhookSecret();
      const secretCiphertext = await encryptWebhookSecret(secret, encryptionKey);
      const { error } = await auth.db.from("api_webhook_secrets").upsert(
        {
          webhook_id: id,
          secret_ciphertext: secretCiphertext,
          key_version: "v1",
          rotated_at: new Date().toISOString(),
        },
        { onConflict: "webhook_id" },
      );
      if (error) throw error;
      await audit(workspace.id, auth.userId, "webhook.secret_rotated", id, {});
      return json({ data: { id, secret } });
    }

    if (action === "update_webhook") {
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const events = body?.events;
      if (
        !name ||
        name.length > 100 ||
        !Array.isArray(events) ||
        events.length < 1 ||
        events.some(
          (event) =>
            !supportedWebhookEvents.includes(event as (typeof supportedWebhookEvents)[number]),
        )
      ) {
        return json(
          { error: { code: "invalid_webhook", message: "بيانات Webhook غير صالحة" } },
          400,
        );
      }
      const endpointUrl = await validateWebhookUrl(
        typeof body?.endpoint_url === "string" ? body.endpoint_url : "",
      );
      const { data, error } = await auth.db
        .from("api_webhooks")
        .update({ name, endpoint_url: endpointUrl, events: [...new Set(events)] })
        .eq("id", id)
        .eq("workspace_id", workspace.id)
        .eq("owner_user_id", auth.userId)
        .select("id,name,endpoint_url,events,is_active,updated_at")
        .single();
      if (error) throw error;
      await audit(workspace.id, auth.userId, "webhook.updated", id, {
        name,
        events: [...new Set(events)],
      });
      return json({ data });
    }
    return json({ error: { code: "invalid_action", message: "عملية Webhook غير مدعومة" } }, 400);
  } catch (error) {
    console.error(
      "[api-access] webhook update failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json({ error: { code: "webhook_update_failed", message: "تعذر تحديث Webhook" } }, 503);
  }
}

async function deleteWebhook(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id)
    return json({ error: { code: "invalid_request", message: "معرّف Webhook غير صالح" } }, 400);
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data, error } = await auth.db
      .from("api_webhooks")
      .delete()
      .eq("id", id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) return json({ error: { code: "not_found", message: "Webhook غير موجود" } }, 404);
    await audit(workspace.id, auth.userId, "webhook.deleted", id, {});
    return json({ data: { id, deleted: true } });
  } catch {
    return json({ error: { code: "webhook_delete_failed", message: "تعذر حذف Webhook" } }, 503);
  }
}

async function retryWebhookDelivery(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id)
    return json(
      { error: { code: "invalid_request", message: "معرّف محاولة الإرسال غير صالح" } },
      400,
    );
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data: failedDelivery, error: deliveryError } = await auth.db
      .from("api_webhook_deliveries")
      .select("id,state")
      .eq("id", id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .maybeSingle();
    if (deliveryError) throw deliveryError;
    if (!failedDelivery)
      return json({ error: { code: "not_found", message: "محاولة الإرسال غير موجودة" } }, 404);
    if (failedDelivery.state !== "failed")
      return json(
        { error: { code: "invalid_state", message: "يمكن إعادة المحاولة للفشل فقط" } },
        409,
      );
    const { data, error } = await auth.db.rpc("dafter_api_retry_webhook_delivery", {
      p_owner_user_id: auth.userId,
      p_delivery_id: id,
    });
    if (error) throw error;
    if (!data)
      return json({ error: { code: "retry_conflict", message: "تعذر جدولة إعادة المحاولة" } }, 409);
    await audit(workspace.id, auth.userId, "webhook.delivery_retry_scheduled", id, {});
    return json({ data: { id, state: "pending" } });
  } catch {
    return json({ error: { code: "retry_failed", message: "تعذر إعادة المحاولة" } }, 503);
  }
}

async function createInboundIntegration(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100)
    return json({ error: { code: "invalid_inbound", message: "أدخل اسم الربط" } }, 400);
  const encryptionKey = process.env["API_WEBHOOK_ENCRYPTION_KEY"];
  if (!encryptionKey)
    return json(
      {
        error: {
          code: "webhook_encryption_unconfigured",
          message: "مفتاح تشفير Webhooks غير مهيأ على الخادم",
        },
      },
      503,
    );
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const secret = generateWebhookSecret();
    const { data, error } = await auth.db
      .from("api_inbound_integrations")
      .upsert(
        {
          workspace_id: workspace.id,
          owner_user_id: auth.userId,
          provider: "modulator",
          name,
          secret_ciphertext: await encryptWebhookSecret(secret, encryptionKey),
          accepted_events: ["order.created", "order.updated"],
          is_active: true,
        },
        { onConflict: "workspace_id,provider" },
      )
      .select("id,name,is_active,accepted_events")
      .single();
    if (error) throw error;
    await audit(workspace.id, auth.userId, "inbound_integration.created", data.id, {
      provider: "modulator",
    });
    return json({ data: { integration: data, secret } }, 201);
  } catch (error) {
    console.error(
      "[api-access] inbound create failed",
      error instanceof Error ? error.message : "unknown",
    );
    return json(
      { error: { code: "inbound_creation_failed", message: "تعذر إنشاء ربط Modulator" } },
      503,
    );
  }
}

async function updateInboundIntegration(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  const id = typeof body?.id === "string" ? body.id : "";
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data: existing } = await auth.db
      .from("api_inbound_integrations")
      .select("id")
      .eq("id", id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .maybeSingle();
    if (!existing)
      return json({ error: { code: "not_found", message: "ربط Modulator غير موجود" } }, 404);
    if (body?.action === "toggle_inbound") {
      if (typeof body.is_active !== "boolean")
        return json({ error: { code: "invalid_request", message: "حالة الربط غير صالحة" } }, 400);
      const { error } = await auth.db
        .from("api_inbound_integrations")
        .update({ is_active: body.is_active })
        .eq("id", id);
      if (error) throw error;
      return json({ data: { id, is_active: body.is_active } });
    }
    if (body?.action === "rotate_inbound_secret") {
      const key = process.env["API_WEBHOOK_ENCRYPTION_KEY"];
      if (!key)
        return json(
          { error: { code: "webhook_encryption_unconfigured", message: "مفتاح التشفير غير مهيأ" } },
          503,
        );
      const secret = generateWebhookSecret();
      const { error } = await auth.db
        .from("api_inbound_integrations")
        .update({ secret_ciphertext: await encryptWebhookSecret(secret, key) })
        .eq("id", id);
      if (error) throw error;
      return json({ data: { id, secret } });
    }
    return json({ error: { code: "invalid_action", message: "عملية غير مدعومة" } }, 400);
  } catch {
    return json({ error: { code: "inbound_update_failed", message: "تعذر تحديث الربط" } }, 503);
  }
}

async function deleteInboundIntegration(request: Request) {
  const auth = await authenticated(request);
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as AccessBody | null;
  try {
    const workspace = await ensureWorkspace(auth.db, auth.userId);
    const { data, error } = await auth.db
      .from("api_inbound_integrations")
      .delete()
      .eq("id", body?.id)
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", auth.userId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) return json({ error: { code: "not_found", message: "الربط غير موجود" } }, 404);
    return json({ data: { id: data.id, deleted: true } });
  } catch {
    return json({ error: { code: "inbound_delete_failed", message: "تعذر حذف الربط" } }, 503);
  }
}

async function postAccessRequest(request: Request) {
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as AccessBody | null;
  if (body?.action === "create_webhook") return createWebhook(request);
  if (body?.action === "create_inbound") return createInboundIntegration(request);
  return createKey(request);
}

async function patchAccessRequest(request: Request) {
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as AccessBody | null;
  if (typeof body?.api_enabled === "boolean") return setApiEnabled(request);
  if (body?.action === "rotate_key") return rotateKey(request);
  if (body?.action === "toggle_inbound" || body?.action === "rotate_inbound_secret")
    return updateInboundIntegration(request);
  return updateWebhook(request);
}

async function deleteAccessRequest(request: Request) {
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as AccessBody | null;
  if (body?.action === "delete_webhook") return deleteWebhook(request);
  if (body?.action === "retry_webhook_delivery") return retryWebhookDelivery(request);
  if (body?.action === "delete_inbound") return deleteInboundIntegration(request);
  return revokeKey(request);
}

export const Route = createFileRoute("/api/internal/api-access")({
  server: {
    handlers: {
      GET: ({ request }) => getAccess(request),
      PATCH: ({ request }) => patchAccessRequest(request),
      POST: ({ request }) => postAccessRequest(request),
      DELETE: ({ request }) => deleteAccessRequest(request),
    },
  },
});
