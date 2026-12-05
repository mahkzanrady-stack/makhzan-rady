import { z } from "zod";
import {
  decodeCursor,
  encodeCursor,
  hasApiScope,
  isUuid,
  maskSensitiveData,
  normalizeApiScopes,
  readBodyBytesLimited,
  RequestBodyTooLargeError,
  safeRequestId,
  sha256Hex,
} from "@/lib/api-security";
import type { ApiScope } from "@/lib/api-security";
/* eslint-disable @typescript-eslint/no-explicit-any */

const json = (payload: unknown, status: number, requestId: string) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });

const success = (
  data: unknown,
  requestId: string,
  meta: Record<string, unknown> = {},
  status = 200,
) => json({ data, meta: { ...meta, request_id: requestId } }, status, requestId);

const failure = (
  code: string,
  message: string,
  status: number,
  requestId: string,
  details?: unknown,
) =>
  json(
    {
      error: {
        code,
        message,
        ...(details ? { details: maskSensitiveData(details) } : {}),
        request_id: requestId,
      },
    },
    status,
    requestId,
  );

const orderCreateSchema = z
  .object({
    beneficiary_id: z.string().uuid().nullable().optional(),
    zone_id: z.string().uuid(),
    items: z
      .array(
        z
          .object({
            product_id: z.string().uuid(),
            variant_id: z.string().uuid().nullable().optional(),
            quantity: z.number().finite().positive().max(1_000_000),
            unit_price: z.number().finite().nonnegative().max(1_000_000_000).optional(),
            notes: z.string().max(500).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    address: z.string().max(1000).optional().nullable(),
    notes: z.string().max(2000).optional().nullable(),
    customer_name: z.string().max(160).optional().nullable(),
    customer_phone: z.string().max(80).optional().nullable(),
  })
  .strict()
  .refine((body) => Boolean(body.beneficiary_id || body.customer_name?.trim()), {
    message: "customer_name_required_when_beneficiary_missing",
  });

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function validDate(value: string | null): string | null | false {
  if (value == null) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;
  return new Date(timestamp).toISOString();
}

function validLimit(value: string | null): number {
  if (!value) return 50;
  if (!/^\d{1,3}$/.test(value)) return -1;
  return Math.min(200, Math.max(1, Number(value)));
}

function getRequiredScope(method: string, path: string): ApiScope | null {
  if (path === "health" || path === "capabilities") return null;
  if (path === "orders" || /^orders\/[0-9a-f-]{36}(\/tracking)?$/i.test(path))
    return method === "POST" ? "orders.write" : "orders.read";
  if (path === "products" || /^products\/[0-9a-f-]{36}$/i.test(path))
    return method === "POST" ? "products.write" : "products.read";
  if (path === "customers" || /^customers\/[0-9a-f-]{36}$/i.test(path))
    return method === "POST" ? "customers.write" : "customers.read";
  if (path === "shipments" || /^shipments\/[0-9a-f-]{36}(\/events)?$/i.test(path))
    return method === "POST" ? "shipments.write" : "shipments.read";
  if (
    path === "inventory/movements" ||
    path === "warehouses" ||
    /^warehouses\/[0-9a-f-]{36}\/stock$/i.test(path)
  )
    return "inventory.read";
  if (
    [
      "operations",
      "ledger",
      "accounts",
      "invoices",
      "payments",
      "expenses",
      "reports/financial-summary",
      "ledger",
    ].includes(path)
  )
    return "accounting.read";
  return null;
}

async function recordLog(
  admin: any,
  context: { workspaceId: string; ownerId: string; apiKeyId: string | null; requestId: string },
  request: Request,
  path: string,
  response: Response,
  startedAt: number,
) {
  try {
    const url = new URL(request.url);
    const summary = maskSensitiveData(Object.fromEntries(url.searchParams.entries()));
    await admin.from("api_request_logs").insert({
      workspace_id: context.workspaceId,
      owner_user_id: context.ownerId,
      api_key_id: context.apiKeyId,
      request_id: context.requestId,
      direction: "inbound",
      method: request.method,
      path: `/api/public/v1/${context.workspaceId}/${path}`.slice(0, 500),
      status_code: response.status,
      duration_ms: Math.max(0, Date.now() - startedAt),
      request_summary: summary,
      response_summary: { status: response.status },
      error_code: response.status >= 400 ? "request_failed" : null,
    });
  } catch (error) {
    console.error(
      "[public-api] request log failed",
      error instanceof Error ? error.message : "unknown",
    );
  }
}

function orderedListQuery(
  admin: any,
  table: string,
  columns: string,
  ownerId: string,
  url: URL,
  allowedSorts: readonly string[],
) {
  const limit = validLimit(url.searchParams.get("limit"));
  if (limit < 0) throw new ApiError("invalid_limit", "قيمة limit غير صالحة", 400);
  const createdFrom = validDate(url.searchParams.get("created_from"));
  const createdTo = validDate(url.searchParams.get("created_to"));
  if (createdFrom === false || createdTo === false)
    throw new ApiError("invalid_date", "صيغة التاريخ غير صالحة", 400);
  const sort = url.searchParams.get("sort") ?? "created_at";
  if (!allowedSorts.includes(sort)) throw new ApiError("invalid_sort", "حقل الفرز غير مسموح", 400);
  const direction = url.searchParams.get("order") ?? "desc";
  if (direction !== "asc" && direction !== "desc")
    throw new ApiError("invalid_sort", "اتجاه الفرز غير صالح", 400);
  let cursor: ReturnType<typeof decodeCursor>;
  try {
    cursor = decodeCursor(url.searchParams.get("cursor"));
  } catch {
    throw new ApiError("invalid_cursor", "قيمة cursor غير صالحة", 400);
  }
  let query = admin.from(table).select(columns).eq("user_id", ownerId);
  if (createdFrom) query = query.gte("created_at", createdFrom);
  if (createdTo) query = query.lte("created_at", createdTo);
  if (cursor) {
    if (sort === "id")
      query = direction === "desc" ? query.lt("id", cursor.id) : query.gt("id", cursor.id);
    else {
      const operator = direction === "desc" ? "lt" : "gt";
      query = query.or(
        `created_at.${operator}.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.${operator}.${cursor.id})`,
      );
    }
  }
  query = query
    .order(sort, { ascending: direction === "asc" })
    .order("id", { ascending: direction === "asc" })
    .limit(limit + 1);
  return { query, limit };
}

class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
  }
}

async function listResource(
  admin: any,
  ownerId: string,
  path: string,
  url: URL,
  requestId: string,
) {
  const configurations: Record<string, { table: string; columns: string; sort: string[] }> = {
    orders: {
      table: "orders",
      columns:
        "id,order_no,beneficiary_id,zone_id,agent_id,status,settlement_status,is_postponed,postponed_until,address,notes,total_amount,occurred_at,created_at,updated_at,return_state",
      sort: ["created_at", "id"],
    },
    products: {
      table: "products",
      columns:
        "id,name,unit,opening_stock,sale_price,purchase_price,is_active,created_at,updated_at",
      sort: ["created_at", "id"],
    },
    customers: {
      table: "beneficiaries",
      columns: "id,name,kind,phone,is_active,created_at,updated_at",
      sort: ["created_at", "id"],
    },
    operations: {
      table: "operations",
      columns:
        "id,operation_no,type,status,context,total_amount,paid_amount,remaining_amount,cost_amount,reference,category,notes,occurred_at,created_at,updated_at",
      sort: ["created_at", "id"],
    },
    ledger: {
      table: "agent_ledger",
      columns:
        "id,agent_id,entry_type,amount,gross_amount,shipping_amount,order_id,receipt_id,return_id,payment_id,adjustment_id,closing_id,delivery_id,description,occurred_at,created_at,reversal_of",
      sort: ["created_at", "id"],
    },
    shipments: {
      table: "order_deliveries",
      columns: "id,delivery_no,order_id,agent_id,value,notes,occurred_at,created_at",
      sort: ["created_at", "id"],
    },
    "inventory/movements": {
      table: "inventory_effects",
      columns:
        "id,operation_id,operation_item_id,product_id,quantity_delta,direction,unit_cost,total_cost,occurred_at,location,agent_id,order_id,source_type,source_id,created_at",
      sort: ["created_at", "id"],
    },
  };
  const config = configurations[path];
  if (!config) throw new ApiError("not_found", "المسار غير موجود", 404);
  const { query: baseQuery, limit } = orderedListQuery(
    admin,
    config.table,
    config.columns,
    ownerId,
    url,
    config.sort,
  );
  let query = baseQuery;
  if (path === "customers") query = query.eq("kind", "customer");
  if (path === "ledger") {
    query = query.is("superseded_at", null);
    const agentId = url.searchParams.get("agent_id");
    if (agentId !== null) {
      if (!isUuid(agentId)) throw new ApiError("invalid_filter", "معرّف المندوب غير صالح", 400);
      query = query.eq("agent_id", agentId);
    }
    const entryType = url.searchParams.get("entry_type");
    if (entryType !== null) {
      const allowedEntryTypes = [
        "receipt_value",
        "receipt_shipping",
        "return_value",
        "return_shipping",
        "payment_in",
        "payment_out",
        "discount",
        "penalty",
        "adjustment",
        "settlement",
        "delivery_net",
        "sender_shipping",
      ];
      if (!allowedEntryTypes.includes(entryType))
        throw new ApiError("invalid_filter", "نوع قيد الدفتر غير مسموح", 400);
      query = query.eq("entry_type", entryType);
    }
  }
  if (path === "products" && url.searchParams.has("is_active")) {
    const value = url.searchParams.get("is_active");
    if (value !== "true" && value !== "false")
      throw new ApiError("invalid_filter", "قيمة is_active غير صالحة", 400);
    query = query.eq("is_active", value === "true");
  }
  if (path === "orders" && url.searchParams.has("status")) {
    const value = url.searchParams.get("status") ?? "";
    if (!/^[a-z_]{1,32}$/.test(value))
      throw new ApiError("invalid_filter", "حالة الطلب غير صالحة", 400);
    query = query.eq("status", value);
  }
  if (url.searchParams.has("q") && ["products", "customers"].includes(path)) {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length > 100) throw new ApiError("invalid_filter", "نص البحث طويل جدًا", 400);
    if (q) query = query.ilike("name", `%${q.replace(/[\\%_]/g, "\\$&")}%`);
  }
  const { data, error } = await query;
  if (error) throw new ApiError("query_failed", "تعذر تنفيذ الاستعلام", 503);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last && typeof last["id"] === "string" && typeof last["created_at"] === "string"
      ? encodeCursor({ id: last["id"], created_at: last["created_at"] })
      : null;
  return success(page, requestId, { limit, next_cursor: nextCursor, has_more: hasMore });
}

async function readSingle(admin: any, ownerId: string, path: string, requestId: string) {
  const parts = path.split("/");
  const [collection, id, subresource] = parts;
  if (!id || !isUuid(id)) throw new ApiError("invalid_id", "المعرّف غير صالح", 400);
  if (collection === "orders" && subresource === "tracking") {
    const { data: order, error } = await admin
      .from("orders")
      .select("id,order_no,status,settlement_status,occurred_at,updated_at")
      .eq("id", id)
      .eq("user_id", ownerId)
      .maybeSingle();
    if (error) throw new ApiError("query_failed", "تعذر تحميل التتبع", 503);
    if (!order) throw new ApiError("not_found", "الطلب غير موجود", 404);
    const { data: events, error: eventsError } = await admin
      .from("order_status_history")
      .select("old_status,new_status,reason,source,created_at")
      .eq("order_id", id)
      .eq("user_id", ownerId)
      .order("created_at", { ascending: true })
      .limit(200);
    if (eventsError) throw new ApiError("query_failed", "تعذر تحميل سجل التتبع", 503);
    return { data: { order, events: events ?? [] } };
  }
  const map: Record<string, { table: string; columns: string }> = {
    orders: {
      table: "orders",
      columns:
        "id,order_no,beneficiary_id,zone_id,agent_id,status,settlement_status,is_postponed,postponed_until,address,notes,total_amount,occurred_at,created_at,updated_at,return_state",
    },
    products: {
      table: "products",
      columns:
        "id,name,unit,opening_stock,sale_price,purchase_price,is_active,created_at,updated_at",
    },
    customers: {
      table: "beneficiaries",
      columns: "id,name,kind,phone,is_active,created_at,updated_at",
    },
  };
  const config = map[collection ?? ""];
  if (!config || subresource) throw new ApiError("not_found", "المسار غير موجود", 404);
  let query = admin.from(config.table).select(config.columns).eq("id", id).eq("user_id", ownerId);
  if (collection === "customers") query = query.eq("kind", "customer");
  const { data, error } = await query.maybeSingle();
  if (error) throw new ApiError("query_failed", "تعذر تنفيذ الاستعلام", 503);
  if (!data) throw new ApiError("not_found", "السجل غير موجود", 404);
  return { data };
}

async function createOrder(
  admin: any,
  ownerId: string,
  workspaceId: string,
  apiKey: any,
  request: Request,
  requestId: string,
) {
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (
    idempotencyKey.length < 8 ||
    idempotencyKey.length > 200 ||
    !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)
  ) {
    throw new ApiError(
      "idempotency_key_required",
      "أرسل Idempotency-Key صالحًا بطول 8 إلى 200 حرف",
      400,
    );
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 1_000_000)
    throw new ApiError("payload_too_large", "حجم الطلب أكبر من المسموح", 413);
  let raw: unknown;
  try {
    const bytes = await readBodyBytesLimited(request.body, 1_000_000);
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError)
      throw new ApiError("payload_too_large", "حجم الطلب أكبر من المسموح", 413);
    throw new ApiError("invalid_json", "جسم الطلب يجب أن يكون JSON صالحًا", 400);
  }
  const parsed = orderCreateSchema.safeParse(raw);
  if (!parsed.success)
    throw new ApiError("validation_error", "بيانات الطلب غير صالحة", 422, parsed.error.flatten());
  const payload = parsed.data;
  const requestHash = await sha256Hex(stableJson(payload));
  const { data, error } = await admin.rpc("dafter_api_create_order", {
    p_workspace_id: workspaceId,
    p_owner_user_id: ownerId,
    p_api_key_id: apiKey.id,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_payload: payload,
  });
  if (error) {
    const message = String(error.message ?? "");
    if (message.includes("idempotency_conflict"))
      throw new ApiError(
        "idempotency_conflict",
        "أُعيد استخدام Idempotency-Key مع محتوى مختلف",
        409,
      );
    if (message.includes("idempotency_in_progress"))
      throw new ApiError("idempotency_in_progress", "العملية بهذا المفتاح قيد التنفيذ", 409);
    if (message.includes("api_workspace_disabled"))
      throw new ApiError("api_disabled", "واجهة API متوقفة لهذا الحساب", 403);
    if (message.includes("api_key_not_authorized"))
      throw new ApiError("permission_denied", "مفتاح API لا يملك صلاحية إنشاء الطلبات", 403);
    throw new ApiError(
      "validation_error",
      "تعذر إنشاء الطلب؛ راجع بيانات المنطقة والعميل والمنتجات",
      422,
    );
  }
  const result = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  return success(
    result["data"] ?? result,
    requestId,
    {},
    Number(result["status"]) === 200 ? 200 : 201,
  );
}

export async function handlePublicApiRequest(
  request: Request,
  workspaceId: string,
  splat: string | undefined,
) {
  const startedAt = Date.now();
  const requestId = safeRequestId(request.headers.get("x-request-id"));
  const path = (splat ?? "").replace(/^\/+|\/+$/g, "");
  if (!isUuid(workspaceId))
    return failure("invalid_workspace", "معرّف مساحة العمل غير صالح", 400, requestId);
  if (path.length > 300 || path.includes("..") || path.includes("%2f") || path.includes("%2F")) {
    return failure("invalid_path", "المسار غير صالح", 400, requestId);
  }

  let workspace: { id: string; owner_user_id: string; api_enabled: boolean } | null = null;
  let apiKey: any = null;
  let admin: any = null;
  let response: Response;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    admin = supabaseAdmin as any;
    const workspaceResult = await admin
      .from("api_workspaces")
      .select("id,owner_user_id,api_enabled")
      .eq("id", workspaceId)
      .maybeSingle();
    if (workspaceResult.error)
      throw new ApiError("service_unavailable", "الخدمة غير متاحة مؤقتًا", 503);
    workspace = workspaceResult.data;
    if (!workspace) throw new ApiError("not_found", "مساحة العمل غير موجودة", 404);
    if (!workspace.api_enabled)
      throw new ApiError("api_disabled", "واجهة API متوقفة لهذا الحساب", 403);

    const authorization = request.headers.get("authorization") ?? "";
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice(7).trim()
      : (request.headers.get("x-api-key") ?? "").trim();
    if (!token) throw new ApiError("unauthorized", "أرسل مفتاح API في Authorization: Bearer", 401);
    if (token.length > 200 || !/^dft_(test|live)_[A-Za-z0-9_-]{40,60}$/.test(token)) {
      throw new ApiError("unauthorized", "مفتاح API غير صالح", 401);
    }
    const keyPrefix = token.slice(0, 16);
    const keyResult = await admin
      .from("api_keys")
      .select("id,workspace_id,owner_user_id,key_hash,scopes,expires_at,revoked_at,environment")
      .eq("workspace_id", workspace.id)
      .eq("owner_user_id", workspace.owner_user_id)
      .eq("key_prefix", keyPrefix)
      .limit(1)
      .maybeSingle();
    if (keyResult.error || !keyResult.data)
      throw new ApiError("unauthorized", "مفتاح API غير صالح", 401);
    apiKey = keyResult.data;
    const tokenHash = await sha256Hex(token);
    if (
      !(await (
        await import("@/lib/api-security")
      ).constantTimeStringEqual(tokenHash, apiKey.key_hash))
    ) {
      throw new ApiError("unauthorized", "مفتاح API غير صالح", 401);
    }
    if (apiKey.revoked_at || (apiKey.expires_at && Date.parse(apiKey.expires_at) <= Date.now())) {
      throw new ApiError("unauthorized", "مفتاح API منتهي أو مبطل", 401);
    }
    if (apiKey.owner_user_id !== workspace.owner_user_id || apiKey.workspace_id !== workspace.id) {
      throw new ApiError("unauthorized", "مفتاح API غير صالح", 401);
    }
    let scopes: string[];
    try {
      scopes = normalizeApiScopes(apiKey.scopes);
    } catch {
      throw new ApiError("permission_denied", "يحتوي المفتاح على صلاحية غير معروفة وتم رفضه", 403);
    }

    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "POST")
      throw new ApiError("method_not_allowed", "الطريقة غير مدعومة", 405);
    const requiredScope = getRequiredScope(method, path);
    if (requiredScope === null && !["health", "capabilities"].includes(path))
      throw new ApiError("not_found", "المسار غير موجود", 404);
    if (requiredScope && !hasApiScope(scopes, requiredScope))
      throw new ApiError("permission_denied", "لا يملك المفتاح الصلاحية المطلوبة", 403);

    const { data: withinRateLimit, error: rateLimitError } = await admin.rpc(
      "dafter_api_take_rate_limit",
      {
        p_workspace_id: workspace.id,
        p_owner_user_id: workspace.owner_user_id,
        p_api_key_id: apiKey.id,
      },
    );
    if (rateLimitError) throw new ApiError("service_unavailable", "تعذر التحقق من حد الطلبات", 503);
    if (!withinRateLimit)
      throw new ApiError("rate_limited", "تم تجاوز حد 120 طلبًا في الدقيقة لهذا المفتاح", 429);

    await admin
      .from("api_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", apiKey.id)
      .eq("workspace_id", workspace.id);
    const url = new URL(request.url);
    if (method === "GET" && path === "health") {
      response = success({ status: "ok", api_version: "v1" }, requestId);
    } else if (method === "GET" && path === "capabilities") {
      response = success(
        {
          api_version: "v1",
          endpoints: [
            "GET /orders",
            "GET /orders/{id}",
            "GET /orders/{id}/tracking",
            "POST /orders",
            "GET /products",
            "GET /customers",
            "GET /operations",
            "GET /ledger",
            "GET /shipments",
            "GET /inventory/movements",
          ],
        },
        requestId,
      );
    } else if (method === "POST" && path === "orders") {
      response = await createOrder(
        admin,
        workspace.owner_user_id,
        workspace.id,
        apiKey,
        request,
        requestId,
      );
    } else if (
      method === "GET" &&
      [
        "orders",
        "products",
        "customers",
        "operations",
        "ledger",
        "shipments",
        "inventory/movements",
      ].includes(path)
    ) {
      response = await listResource(admin, workspace.owner_user_id, path, url, requestId);
    } else if (
      method === "GET" &&
      /^(orders|products|customers)\/[0-9a-f-]{36}(\/tracking)?$/i.test(path)
    ) {
      const result = await readSingle(admin, workspace.owner_user_id, path, requestId);
      response = success(result.data, requestId);
    } else {
      throw new ApiError("not_found", "المسار غير موجود أو غير مدعوم", 404);
    }
  } catch (error) {
    if (error instanceof ApiError)
      response = failure(error.code, error.message, error.status, requestId, error.details);
    else {
      console.error(
        "[public-api] request failed",
        error instanceof Error ? error.message : "unknown",
      );
      response = failure("internal_error", "حدث خطأ داخلي أثناء معالجة الطلب", 500, requestId);
    }
  }

  if (admin && workspace) {
    await recordLog(
      admin,
      {
        workspaceId: workspace.id,
        ownerId: workspace.owner_user_id,
        apiKeyId: apiKey?.id ?? null,
        requestId,
      },
      request,
      path,
      response,
      startedAt,
    );
  }
  return response;
}
