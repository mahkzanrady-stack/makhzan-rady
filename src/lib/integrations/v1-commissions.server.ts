/**
 * v1 commissions events:
 * - `commission.accrued` / `commission.reversed` upsert into
 *   `integration_commissions` on the unique
 *   `(user_id, app_slug, installation_id, external_fee_id)`.
 * - `accrued -> reversed` is allowed and sets `reversed_at`.
 * - The reverse transition (`reversed -> accrued`) is rejected with
 *   `409 invalid_commission_transition`.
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

export async function handleCommissionEvent(input: {
  auth: IntegrationAuthContext;
  body: Record<string, unknown>;
  eventType: string;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const { auth, body, eventType } = input;
  const externalFeeId = str(body["external_fee_id"]) ?? str(body["fee_id"]);
  const amount = num(body["amount"]);
  const occurredAt = str(body["occurred_at"]) ?? new Date().toISOString();

  if (!externalFeeId || amount === null || amount < 0) {
    return { status: 400, payload: { error: "invalid_commission_event" } };
  }

  const targetStatus = eventType === "commission.reversed" ? "reversed" : "accrued";

  const { data: existing } = await (supabaseAdmin as any)
    .from("integration_commissions")
    .select("id, status")
    .eq("user_id", auth.userId)
    .eq("app_slug", auth.appSlug)
    .eq("installation_id", auth.installationId)
    .eq("external_fee_id", externalFeeId)
    .maybeSingle();

  if (existing) {
    const currentStatus = (existing as { status: string }).status;
    if (currentStatus === "reversed" && targetStatus === "accrued") {
      return { status: 409, payload: { error: "invalid_commission_transition" } };
    }
  }

  let merchantId: string | null = null;
  const traderExternalId = str(body["trader_external_id"]) ?? str(body["trader_id"]);
  if (traderExternalId) {
    const { data: merchantData } = await (supabaseAdmin as any)
      .from("integration_merchants")
      .select("id")
      .eq("user_id", auth.userId)
      .eq("app_slug", auth.appSlug)
      .eq("installation_id", auth.installationId)
      .eq("environment", auth.environment)
      .eq("trader_external_id", traderExternalId)
      .maybeSingle();
    if (merchantData) merchantId = (merchantData as { id: string }).id;
  }

  // An explicit `dafter_order_id` must belong to the authenticated user;
  // another workspace's order is rejected instead of written as-is.
  let orderId: string | null = null;
  const explicitOrderId = str(body["dafter_order_id"]);
  if (explicitOrderId) {
    const { data: ownedOrder } = await supabaseAdmin
      .from("orders")
      .select("id")
      .eq("user_id", auth.userId)
      .eq("id", explicitOrderId)
      .maybeSingle();
    if (!ownedOrder) {
      return { status: 422, payload: { error: "order_mapping_not_found" } };
    }
    orderId = (ownedOrder as { id: string }).id;
  } else if (str(body["modrator_order_id"])) {
    const { data: orderData } = await supabaseAdmin
      .from("orders")
      .select("id")
      .eq("user_id", auth.userId)
      .eq("modrator_order_id", str(body["modrator_order_id"]) as string)
      .maybeSingle();
    if (orderData) orderId = (orderData as { id: string }).id;
  }

  const row = {
    user_id: auth.userId,
    app_slug: auth.appSlug,
    installation_id: auth.installationId,
    environment: auth.environment,
    external_fee_id: externalFeeId,
    merchant_id: merchantId,
    order_id: orderId,
    amount,
    status: targetStatus,
    currency: str(body["currency"]) ?? "EGP",
    occurred_at: new Date(occurredAt).toISOString(),
    reversed_at:
      targetStatus === "reversed"
        ? new Date(str(body["reversed_at"]) ?? occurredAt).toISOString()
        : null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await (supabaseAdmin as any)
    .from("integration_commissions")
    .upsert(row, {
      onConflict: "user_id,app_slug,installation_id,external_fee_id",
    })
    .select("id")
    .single();
  if (error || !data) {
    return { status: 500, payload: { error: "commission_upsert_failed" } };
  }

  return {
    status: 200,
    payload: {
      commission_id: (data as { id: string }).id,
      external_fee_id: externalFeeId,
      status: targetStatus,
    },
  };
}
