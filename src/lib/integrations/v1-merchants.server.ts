/**
 * v1 merchant events:
 * - `trader.upserted`: upsert into `integration_merchants`.
 * - `order.trader_assigned`: link order (by dafter_order_id or
 *   modrator_order_id) to trader in `order_merchant_assignments`.
 *   User/installation/environment mismatches are rejected (403/422).
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { IntegrationAuthContext } from "@/lib/integrations/integration-auth.server";

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export async function handleTraderUpserted(input: {
  auth: IntegrationAuthContext;
  body: Record<string, unknown>;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const { auth, body } = input;
  const traderExternalId = str(body["trader_external_id"]) ?? str(body["trader_id"]);
  const name = str(body["name"]);
  if (!traderExternalId || !name) {
    return { status: 400, payload: { error: "invalid_trader_upserted" } };
  }

  const row = {
    user_id: auth.userId,
    app_slug: auth.appSlug,
    installation_id: auth.installationId,
    environment: auth.environment,
    trader_external_id: traderExternalId,
    code: str(body["code"]),
    name,
    phone: str(body["phone"]),
    email: str(body["email"]),
    status: str(body["status"]) ?? "active",
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await (supabaseAdmin as any)
    .from("integration_merchants")
    .upsert(row, {
      onConflict: "user_id,app_slug,installation_id,environment,trader_external_id",
    })
    .select("id")
    .single();
  if (error || !data) {
    return { status: 500, payload: { error: "trader_upsert_failed" } };
  }

  return { status: 200, payload: { merchant_id: (data as { id: string }).id, trader_external_id: traderExternalId } };
}

export async function handleOrderTraderAssigned(input: {
  auth: IntegrationAuthContext;
  body: Record<string, unknown>;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const { auth, body } = input;
  const traderExternalId = str(body["trader_external_id"]) ?? str(body["trader_id"]);
  const dafterOrderId = str(body["dafter_order_id"]);
  const modratorOrderId = str(body["modrator_order_id"]);

  if (!traderExternalId || (!dafterOrderId && !modratorOrderId)) {
    return { status: 400, payload: { error: "invalid_order_trader_assigned" } };
  }

  // Explicit scope checks: payload-provided user/installation/environment
  // must match the authenticated installation.
  const bodyUserId = str(body["user_id"]);
  if (bodyUserId && bodyUserId !== auth.userId) {
    return { status: 403, payload: { error: "user_mismatch" } };
  }
  const bodyInstallationId = str(body["installation_id"]);
  if (bodyInstallationId && bodyInstallationId !== auth.installationId) {
    return { status: 403, payload: { error: "installation_mismatch" } };
  }
  const bodyEnvironment = str(body["environment"]);
  if (bodyEnvironment && bodyEnvironment !== auth.environment) {
    return { status: 422, payload: { error: "environment_mismatch" } };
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

  let orderQuery = supabaseAdmin.from("orders").select("id, user_id").eq("user_id", auth.userId);
  orderQuery = dafterOrderId
    ? orderQuery.eq("id", dafterOrderId)
    : orderQuery.eq("modrator_order_id", modratorOrderId as string);
  const { data: orderData } = await orderQuery.maybeSingle();
  if (!orderData) {
    return { status: 422, payload: { error: "order_mapping_not_found" } };
  }
  const orderId = (orderData as { id: string }).id;

  const { error } = await (supabaseAdmin as any).from("order_merchant_assignments").upsert(
    {
      user_id: auth.userId,
      order_id: orderId,
      merchant_id: merchantId,
      app_slug: auth.appSlug,
      installation_id: auth.installationId,
      environment: auth.environment,
    },
    { onConflict: "order_id,merchant_id" },
  );
  if (error) {
    return { status: 500, payload: { error: "order_trader_assignment_failed" } };
  }

  return { status: 200, payload: { order_id: orderId, merchant_id: merchantId } };
}
