/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sha256Hex } from "@/lib/oauth/crypto.server";
import { verifyModratorWebhookSignature } from "./modrator-webhook.server";

type CustomerPayload = {
  name: string;
  phone: string;
  alternate_phone?: string;
  governorate?: string;
  city?: string;
  address?: string;
  landmark?: string;
};
type ItemPayload = {
  modrator_product_id?: string;
  modrator_variant_id?: string;
  name?: string;
  quantity: number;
  unit_price: number;
  cost_price?: number;
  total_price?: number;
  notes?: string;
};
type OrderPayload = {
  event: "order.created" | "order.updated" | "order.status_changed" | "order.cancelled";
  modrator_order_id: string;
  occurred_at: string;
  delivery_zone_id?: string;
  customer?: CustomerPayload;
  merchant?: { merchant_id?: string; name?: string; phone?: string };
  items?: ItemPayload[];
  financials?: { items_subtotal: number; shipping_fee: number; total_cod_amount: number };
  status?: string;
  notes?: string;
};

export function escapeSqlLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function fail(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
}
function validUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function positiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function parsePayload(value: unknown): OrderPayload | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Partial<OrderPayload>;
  if (
    !p.event ||
    !["order.created", "order.updated", "order.status_changed", "order.cancelled"].includes(
      p.event,
    ) ||
    typeof p.modrator_order_id !== "string" ||
    !p.modrator_order_id.trim() ||
    typeof p.occurred_at !== "string"
  )
    return null;
  if (p.event === "order.status_changed" || p.event === "order.cancelled") return p as OrderPayload;
  if (
    !p.customer ||
    !Array.isArray(p.items) ||
    p.items.length < 1 ||
    !p.financials ||
    (p.delivery_zone_id !== undefined && !validUuid(p.delivery_zone_id))
  )
    return null;
  const customer = p.customer as CustomerPayload;
  if (
    typeof customer.name !== "string" ||
    !customer.name.trim() ||
    typeof customer.phone !== "string" ||
    !customer.phone.trim()
  )
    return null;
  const financials = p.financials as OrderPayload["financials"];
  if (
    !financials ||
    !positiveNumber(financials.items_subtotal) ||
    !positiveNumber(financials.shipping_fee) ||
    !positiveNumber(financials.total_cod_amount)
  )
    return null;
  for (const item of p.items as ItemPayload[]) {
    if (
      !item ||
      (typeof item.modrator_product_id !== "string" && typeof item.name !== "string") ||
      typeof item.quantity !== "number" ||
      item.quantity <= 0 ||
      !positiveNumber(item.unit_price) ||
      (item.cost_price !== undefined && !positiveNumber(item.cost_price))
    )
      return null;
  }
  return p as OrderPayload;
}

async function resolveDafterUser(request: Request): Promise<string | null> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (token.length < 16 || token.length > 8192) return null;
  const tokenHash = await sha256Hex(token);
  const { data: tokenRow, error } = await supabaseAdmin
    .from("oauth_server_tokens")
    .select("user_id,client_id,scopes")
    .eq("access_token_hash", tokenHash)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !tokenRow || !tokenRow.scopes.includes("user:profile")) return null;
  const { data: client } = await supabaseAdmin
    .from("oauth_server_clients")
    .select("name,is_active")
    .eq("id", tokenRow.client_id)
    .eq("name", "Modrator")
    .eq("is_active", true)
    .maybeSingle();
  return client ? tokenRow.user_id : null;
}

async function findOrCreateCustomer(userId: string, input: CustomerPayload) {
  const db = supabaseAdmin as any;
  const { data: existing, error: lookupError } = await db
    .from("beneficiaries")
    .select("id")
    .eq("user_id", userId)
    .eq("kind", "customer")
    .eq("phone", input.phone.trim())
    .maybeSingle();
  if (lookupError) throw new Error("customer_lookup_failed");
  const fields = {
    name: input.name.trim(),
    phone: input.phone.trim(),
    alternate_phone: input.alternate_phone?.trim() || null,
    city: input.city?.trim() || null,
    landmark: input.landmark?.trim() || null,
    notes: input.governorate?.trim() || null,
    updated_at: new Date().toISOString(),
  };
  if (existing) {
    const { error } = await db
      .from("beneficiaries")
      .update(fields)
      .eq("id", existing.id)
      .eq("user_id", userId);
    if (error) throw new Error("customer_update_failed");
    return existing.id as string;
  }
  const { data, error } = await db
    .from("beneficiaries")
    .insert({ ...fields, user_id: userId, kind: "customer", is_active: true })
    .select("id")
    .single();
  if (error || !data) throw new Error("customer_create_failed");
  return data.id as string;
}

async function findOrCreateMerchant(userId: string, input: OrderPayload["merchant"]) {
  if (!input?.merchant_id && !input?.phone && !input?.name) return null;
  const db = supabaseAdmin as any;
  let query = db.from("beneficiaries").select("id").eq("user_id", userId).eq("kind", "supplier");
  if (input.merchant_id) query = query.eq("modrator_merchant_id", input.merchant_id);
  else if (input.phone) query = query.eq("phone", input.phone.trim());
  else query = query.eq("name", input.name?.trim());
  const { data: existing, error } = await query.maybeSingle();
  if (error) throw new Error("merchant_lookup_failed");
  if (existing) return existing.id as string;
  const { data, error: insertError } = await db
    .from("beneficiaries")
    .insert({
      user_id: userId,
      kind: "supplier",
      name: input.name?.trim() || input.merchant_id || "Modrator merchant",
      phone: input.phone?.trim() || null,
      modrator_merchant_id: input.merchant_id || null,
      is_active: true,
    })
    .select("id")
    .single();
  if (insertError || !data) throw new Error("merchant_create_failed");
  return data.id as string;
}

async function resolveItems(userId: string, items: ItemPayload[]) {
  const db = supabaseAdmin as any;
  const rows: Array<{
    productId: string;
    variantId: string | null;
    item: ItemPayload;
    unitCost: number;
  }> = [];
  for (const item of items) {
    let product: any = null;
    if (item.modrator_product_id)
      product = (
        await db
          .from("products")
          .select("id,name,purchase_price")
          .eq("user_id", userId)
          .eq("modrator_product_id", item.modrator_product_id)
          .maybeSingle()
      ).data;
    if (!product && item.name) {
      const normalizedName = item.name.trim();
      const { data: nameMatches, error: nameLookupError } = await db
        .from("products")
        .select("id,name,purchase_price")
        .eq("user_id", userId)
        .eq("is_active", true)
        .ilike("name", escapeSqlLikePattern(normalizedName))
        .limit(2);
      if (nameLookupError) throw new Error("product_name_lookup_failed");
      if ((nameMatches?.length ?? 0) > 1) throw new Error("ambiguous_product_name");
      product = nameMatches?.[0] ?? null;
      if (product)
        console.warn("[modrator-orders] resolved product by exact name fallback", {
          userId,
          productId: product.id,
        });
    }
    if (!product) {
      const { data, error } = await db
        .from("products")
        .insert({
          user_id: userId,
          name: item.name?.trim() || `Modrator product ${item.modrator_product_id ?? ""}`.trim(),
          unit: "قطعة",
          opening_stock: 0,
          purchase_price: item.cost_price ?? 0,
          sale_price: item.unit_price,
          is_active: true,
          modrator_product_id: item.modrator_product_id || null,
          notes: "تم إنشاؤه تلقائيًا من Modrator",
        })
        .select("id,name,purchase_price")
        .single();
      if (error || !data) throw new Error("fallback_product_create_failed");
      product = data;
    }
    let variantId: string | null = null;
    if (item.modrator_variant_id)
      variantId =
        (
          await db
            .from("product_variants")
            .select("id")
            .eq("user_id", userId)
            .eq("product_id", product.id)
            .eq("modrator_variant_id", item.modrator_variant_id)
            .maybeSingle()
        ).data?.id ?? null;
    rows.push({
      productId: product.id,
      variantId,
      item,
      unitCost: item.cost_price ?? Number(product.purchase_price ?? 0),
    });
  }
  return rows;
}

export async function receiveModratorOrder(request: Request): Promise<Response> {
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const rawBody = await request.text();
  if (rawBody.length > 1_000_000) return fail("payload_too_large", 413);
  try {
    if (
      !(await verifyModratorWebhookSignature(rawBody, request.headers.get("x-modrator-signature")))
    )
      return fail("invalid_signature", 401);
  } catch (error) {
    if (error instanceof Error && error.message === "oauth_vault_secret_not_configured")
      return fail("webhook_not_configured", 503);
    throw error;
  }
  const userId = await resolveDafterUser(request);
  if (!userId) return fail("invalid_bearer_token", 401);
  let payload: OrderPayload | null;
  try {
    payload = parsePayload(JSON.parse(rawBody));
  } catch {
    payload = null;
  }
  if (!payload) return fail("invalid_order_payload", 422);
  const db = supabaseAdmin as any;
  const { data: existing } = await db
    .from("orders")
    .select(
      "id,order_no,status,beneficiary_id,notes,address,total_amount,shipping_cost,zone_id,modrator_order_id,metadata",
    )
    .eq("user_id", userId)
    .eq("modrator_order_id", payload.modrator_order_id)
    .maybeSingle();

  if (payload.event === "order.status_changed" || payload.event === "order.cancelled") {
    if (!existing) return fail("order_not_found", 404);
    const requested = payload.event === "order.cancelled" ? "cancelled" : payload.status;
    if (requested === "cancelled" && ["new", "postponed", "assigned"].includes(existing.status)) {
      const { error } = await db
        .from("orders")
        .update({
          status: "cancelled",
          metadata: { ...(existing.metadata ?? {}), source: "modrator", event: payload.event },
        })
        .eq("id", existing.id)
        .eq("user_id", userId);
      if (error) throw new Error("order_cancel_failed");
      return Response.json({
        order_id: existing.id,
        order_no: existing.order_no,
        updated: true,
        status: "cancelled",
      });
    }
    return Response.json({
      order_id: existing.id,
      order_no: existing.order_no,
      updated: false,
      warning: "order_status_locked_in_dafter",
    });
  }
  if (!payload.customer || !payload.items || !payload.financials)
    return fail("invalid_order_payload", 422);
  if (payload.event === "order.created" && existing) {
    return Response.json({
      order_id: existing.id,
      order_no: existing.order_no,
      updated: false,
      duplicate: true,
    });
  }
  if (payload.delivery_zone_id) {
    const { data: zone } = await db
      .from("delivery_zones")
      .select("id")
      .eq("id", payload.delivery_zone_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!zone) return fail("delivery_zone_not_found", 422);
  } else if (!existing) {
    return fail("delivery_zone_id_required_for_new_order", 422);
  }
  const resolvedZoneId = payload.delivery_zone_id ?? existing?.zone_id;
  const customerId = await findOrCreateCustomer(userId, payload.customer);
  const merchantId = await findOrCreateMerchant(userId, payload.merchant);
  const productRows = await resolveItems(userId, payload.items);
  const metadata = {
    ...(existing?.metadata ?? {}),
    source: "modrator",
    event: payload.event,
    occurred_at: payload.occurred_at,
  };
  if (existing) {
    if (!["new", "postponed"].includes(existing.status)) {
      const note = `تعديل وارد من Modrator (${new Date().toISOString()}): ${payload.notes?.trim() || "تم رفض التعديل المالي لأن الطلب خرج مع المندوب."}`;
      await db
        .from("orders")
        .update({ notes: [existing.notes, note].filter(Boolean).join("\n"), metadata })
        .eq("id", existing.id)
        .eq("user_id", userId);
      return Response.json({
        order_id: existing.id,
        order_no: existing.order_no,
        updated: false,
        warning: "order_locked_financial_update_recorded_as_note",
      });
    }
    const { error: itemDeleteError } = await db
      .from("order_items")
      .delete()
      .eq("order_id", existing.id)
      .eq("user_id", userId);
    if (itemDeleteError) throw new Error("order_items_replace_failed");
    const { error: orderError } = await db
      .from("orders")
      .update({
        beneficiary_id: customerId,
        merchant_id: merchantId,
        zone_id: resolvedZoneId,
        address: payload.customer.address?.trim() || null,
        notes: payload.notes?.trim() || null,
        total_amount: payload.financials.items_subtotal,
        shipping_cost: payload.financials.shipping_fee,
        metadata,
      })
      .eq("id", existing.id)
      .eq("user_id", userId);
    if (orderError) throw new Error("order_update_failed");
    const { error: itemsError } = await db.from("order_items").insert(
      productRows.map(({ productId, variantId, item, unitCost }) => ({
        order_id: existing.id,
        user_id: userId,
        product_id: productId,
        variant_id: variantId,
        quantity: item.quantity,
        unit_price: item.unit_price,
        unit_cost: unitCost,
        total_price: item.total_price ?? item.quantity * item.unit_price,
        notes: item.notes?.trim() || null,
      })),
    );
    if (itemsError) throw new Error("order_items_create_failed");
    return Response.json({
      order_id: existing.id,
      order_no: existing.order_no,
      updated: true,
      duplicate: false,
    });
  }
  const { data: order, error: orderError } = await db
    .from("orders")
    .insert({
      user_id: userId,
      beneficiary_id: customerId,
      merchant_id: merchantId,
      zone_id: resolvedZoneId,
      status: "new",
      settlement_status: "not_due",
      address: payload.customer.address?.trim() || null,
      notes: payload.notes?.trim() || null,
      total_amount: payload.financials.items_subtotal,
      shipping_cost: payload.financials.shipping_fee,
      modrator_order_id: payload.modrator_order_id,
      metadata,
      idempotency_key: `modrator:${payload.modrator_order_id}`,
      occurred_at: payload.occurred_at,
    })
    .select("id,order_no")
    .single();
  if (orderError || !order) throw new Error("order_create_failed");
  const { error: itemsError } = await db.from("order_items").insert(
    productRows.map(({ productId, variantId, item, unitCost }) => ({
      order_id: order.id,
      user_id: userId,
      product_id: productId,
      variant_id: variantId,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_cost: unitCost,
      total_price: item.total_price ?? item.quantity * item.unit_price,
      notes: item.notes?.trim() || null,
    })),
  );
  if (itemsError) {
    await db.from("orders").delete().eq("id", order.id).eq("user_id", userId);
    throw new Error("order_items_create_failed");
  }
  return Response.json(
    { order_id: order.id, order_no: order.order_no, duplicate: false },
    { status: 201 },
  );
}
