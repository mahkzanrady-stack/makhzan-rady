/**
 * v1 inventory events:
 * - `inventory.added` (always positive delta, location warehouse/agent_custody).
 *
 * Product matching is by ID ONLY: `modrator_product_id` first, then
 * `dafter_product_id`. Matching by product name is forbidden; if neither ID
 * matches, the handler returns `422 product_mapping_not_found`.
 * On success a ledger row is inserted (unique idempotency key) and a
 * remaining-balance outbox event is queued for the originating app.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { IntegrationAuthContext } from "@/lib/integrations/integration-auth.server";

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export async function resolveProductByIds(input: {
  userId: string;
  modratorProductId?: string | null;
  dafterProductId?: string | null;
}): Promise<{ id: string; modrator_product_id: string | null } | null> {
  if (input.modratorProductId) {
    const { data } = await supabaseAdmin
      .from("products")
      .select("id, modrator_product_id")
      .eq("user_id", input.userId)
      .eq("modrator_product_id", input.modratorProductId)
      .maybeSingle();
    if (data) return data as { id: string; modrator_product_id: string | null };
  }
  if (input.dafterProductId) {
    const { data } = await supabaseAdmin
      .from("products")
      .select("id, modrator_product_id")
      .eq("user_id", input.userId)
      .eq("id", input.dafterProductId)
      .maybeSingle();
    if (data) return data as { id: string; modrator_product_id: string | null };
  }
  return null;
}

export async function handleInventoryAdded(input: {
  auth: IntegrationAuthContext;
  body: Record<string, unknown>;
  idempotencyKey: string;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const { auth, body } = input;
  const traderExternalId = str(body["trader_external_id"]) ?? str(body["trader_id"]);
  const locationCode = str(body["location_code"]);
  const qty = num(body["quantity"] ?? body["delta_qty"] ?? body["qty"]);

  if (!traderExternalId || !locationCode || qty === null) {
    return { status: 400, payload: { error: "invalid_inventory_added" } };
  }
  if (locationCode !== "warehouse" && locationCode !== "agent_custody") {
    return { status: 422, payload: { error: "invalid_location_code" } };
  }
  if (qty <= 0) {
    return { status: 422, payload: { error: "invalid_inventory_quantity" } };
  }

  const product = await resolveProductByIds({
    userId: auth.userId,
    modratorProductId: str(body["modrator_product_id"]),
    dafterProductId: str(body["dafter_product_id"]) ?? str(body["product_id"]),
  });
  if (!product) {
    return { status: 422, payload: { error: "product_mapping_not_found" } };
  }

  const { data: merchantData } = await (supabaseAdmin as any)
    .from("integration_merchants")
    .select("id")
    .eq("user_id", auth.userId)
    .eq("app_slug", auth.appSlug)
    .eq("installation_id", auth.installationId)
    .eq("environment", auth.environment)
    .eq("trader_external_id", traderExternalId)
    .maybeSingle();
  if (!merchantData) {
    return { status: 422, payload: { error: "merchant_mapping_not_found" } };
  }
  const merchantId = (merchantData as { id: string }).id;

  // A supplied variant must exist for this user AND belong to the resolved
  // product; an unknown/mismatched variant is rejected, never silently
  // downgraded to null.
  const variantId = str(body["dafter_variant_id"]) ?? str(body["modrator_variant_id"]) ?? null;
  let resolvedVariantId: string | null = null;
  if (variantId) {
    let variantQuery = supabaseAdmin
      .from("product_variants")
      .select("id, product_id")
      .eq("user_id", auth.userId)
      .eq("product_id", product.id);
    variantQuery = str(body["dafter_variant_id"])
      ? variantQuery.eq("id", variantId)
      : variantQuery.eq("modrator_variant_id", variantId);
    const { data: variantData } = await variantQuery.maybeSingle();
    if (!variantData) {
      return { status: 422, payload: { error: "variant_mapping_not_found" } };
    }
    resolvedVariantId = (variantData as { id: string }).id;
  }

  // `reference_order_id`, when supplied, must belong to the authenticated
  // user; another workspace's order is rejected instead of recorded.
  const referenceOrderId = str(body["reference_order_id"]);
  if (referenceOrderId) {
    const { data: refOrder } = await supabaseAdmin
      .from("orders")
      .select("id")
      .eq("user_id", auth.userId)
      .eq("id", referenceOrderId)
      .maybeSingle();
    if (!refOrder) {
      return { status: 422, payload: { error: "order_mapping_not_found" } };
    }
  }

  const unitCost = num(body["unit_cost"]) ?? 0;
  const occurredAt = str(body["occurred_at"]) ?? new Date().toISOString();

  const { data: ledgerData, error: ledgerError } = await (supabaseAdmin as any)
    .from("merchant_inventory_ledger")
    .insert({
      user_id: auth.userId,
      app_slug: auth.appSlug,
      installation_id: auth.installationId,
      environment: auth.environment,
      idempotency_key: input.idempotencyKey,
      merchant_id: merchantId,
      product_id: product.id,
      variant_id: resolvedVariantId,
      location_code: locationCode,
      event_type: "added",
      delta_qty: qty,
      unit_cost: unitCost,
      reference_order_id: referenceOrderId,
      occurred_at: occurredAt,
    })
    .select("id")
    .single();
  if (ledgerError || !ledgerData) {
    return { status: 500, payload: { error: "inventory_ledger_insert_failed" } };
  }

  // Remaining balance is scoped to the exact (merchant, product, variant,
  // location) bucket; a null variant matches only null-variant rows.
  let balanceQuery = (supabaseAdmin as any)
    .from("merchant_inventory_balances")
    .select("remaining_qty")
    .eq("user_id", auth.userId)
    .eq("app_slug", auth.appSlug)
    .eq("installation_id", auth.installationId)
    .eq("environment", auth.environment)
    .eq("merchant_id", merchantId)
    .eq("product_id", product.id)
    .eq("location_code", locationCode);
  balanceQuery = resolvedVariantId
    ? balanceQuery.eq("variant_id", resolvedVariantId)
    : balanceQuery.is("variant_id", null);
  const { data: balanceData } = await balanceQuery.maybeSingle();
  const remainingQty = balanceData ? Number((balanceData as { remaining_qty: number }).remaining_qty ?? 0) : qty;

  const eventType =
    locationCode === "warehouse" ? "inventory.remaining_warehouse" : "inventory.remaining_agent_custody";

  await (supabaseAdmin as any).from("integration_outbox_events").insert({
    user_id: auth.userId,
    provider: auth.appSlug,
    app_slug: auth.appSlug,
    installation_id: auth.installationId,
    environment: auth.environment,
    event_type: eventType,
    aggregate_type: "inventory",
    aggregate_id: product.id,
    idempotency_key: `${eventType}:${input.idempotencyKey}`,
    payload: {
      event: eventType,
      trader_external_id: traderExternalId,
      merchant_id: merchantId,
      modrator_product_id: product.modrator_product_id,
      dafter_product_id: product.id,
      variant_id: resolvedVariantId,
      location_code: locationCode,
      remaining_qty: remainingQty,
      occurred_at: occurredAt,
    },
  });

  return {
    status: 200,
    payload: {
      ledger_id: (ledgerData as { id: string }).id,
      remaining_qty: remainingQty,
      event_type: eventType,
    },
  };
}
