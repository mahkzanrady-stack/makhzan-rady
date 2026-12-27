/**
 * v1 inventory read model over `merchant_inventory_balances`.
 * Product matching is by ID only (`modrator_product_id` first, then
 * `dafter_product_id`) — never by product name.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type V1InventoryBalance = {
  merchant_id: string;
  trader_external_id: string | null;
  product_id: string;
  modrator_product_id: string | null;
  dafter_product_id: string;
  variant_id: string | null;
  location_code: string;
  remaining_qty: number;
};

export async function listV1Inventory(input: {
  userId: string;
  appSlug: string;
  installationId: string;
  environment: string;
  traderExternalId?: string | null;
  modratorProductId?: string | null;
  locationCode?: string | null;
  limit: number;
  offset: number;
}): Promise<{ balances: V1InventoryBalance[] }> {
  // Trader/product filters are resolved to merchant/product IDs first and
  // applied on the DB query, so pagination happens after filtering.
  let merchantIdFilter: string | null = null;
  if (input.traderExternalId) {
    const { data: merchantData } = await (supabaseAdmin as any)
      .from("integration_merchants")
      .select("id")
      .eq("user_id", input.userId)
      .eq("app_slug", input.appSlug)
      .eq("installation_id", input.installationId)
      .eq("environment", input.environment)
      .eq("trader_external_id", input.traderExternalId)
      .maybeSingle();
    if (!merchantData) return { balances: [] };
    merchantIdFilter = (merchantData as { id: string }).id;
  }

  let productIdFilter: string | null = null;
  if (input.modratorProductId) {
    const { data: productData } = await supabaseAdmin
      .from("products")
      .select("id")
      .eq("user_id", input.userId)
      .eq("modrator_product_id", input.modratorProductId)
      .maybeSingle();
    if (!productData) return { balances: [] };
    productIdFilter = (productData as { id: string }).id;
  }

  let query = (supabaseAdmin as any)
    .from("merchant_inventory_balances")
    .select("merchant_id, product_id, variant_id, location_code, remaining_qty")
    .eq("user_id", input.userId)
    .eq("app_slug", input.appSlug)
    .eq("installation_id", input.installationId)
    .eq("environment", input.environment)
    .order("merchant_id", { ascending: true })
    .range(input.offset, input.offset + input.limit - 1);

  if (input.locationCode) {
    query = query.eq("location_code", input.locationCode);
  }
  if (merchantIdFilter) {
    query = query.eq("merchant_id", merchantIdFilter);
  }
  if (productIdFilter) {
    query = query.eq("product_id", productIdFilter);
  }

  const { data, error } = await query;
  if (error) throw new Error("v1_inventory_list_failed");

  const rows = (data ?? []) as Array<{
    merchant_id: string;
    product_id: string;
    variant_id: string | null;
    location_code: string;
    remaining_qty: number | string;
  }>;

  const merchantIds = [...new Set(rows.map((r) => r.merchant_id))];
  const productIds = [...new Set(rows.map((r) => r.product_id))];

  const traderByMerchant = new Map<string, string | null>();
  if (merchantIds.length > 0) {
    const { data: merchants } = await (supabaseAdmin as any)
      .from("integration_merchants")
      .select("id, trader_external_id")
      .eq("user_id", input.userId)
      .in("id", merchantIds);
    for (const m of (merchants ?? []) as Array<{ id: string; trader_external_id: string }>) {
      traderByMerchant.set(m.id, m.trader_external_id);
    }
  }

  const modratorIdByProduct = new Map<string, string | null>();
  if (productIds.length > 0) {
    const { data: products } = await supabaseAdmin
      .from("products")
      .select("id, modrator_product_id")
      .eq("user_id", input.userId)
      .in("id", productIds);
    for (const p of (products ?? []) as Array<{ id: string; modrator_product_id: string | null }>) {
      modratorIdByProduct.set(p.id, p.modrator_product_id);
    }
  }

  let balances: V1InventoryBalance[] = rows.map((r) => ({
    merchant_id: r.merchant_id,
    trader_external_id: traderByMerchant.get(r.merchant_id) ?? null,
    product_id: r.product_id,
    modrator_product_id: modratorIdByProduct.get(r.product_id) ?? null,
    dafter_product_id: r.product_id,
    variant_id: r.variant_id,
    location_code: r.location_code,
    remaining_qty: Number(r.remaining_qty ?? 0),
  }));

  return { balances };
}
