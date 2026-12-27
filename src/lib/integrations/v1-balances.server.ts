/**
 * v1 balances events:
 * - `trader.balance_updated`: upserts the read-only balance snapshot in
 *   `integration_merchant_balances`. Kassebni remains the source of truth;
 *   Dafter only mirrors. An `as_of` older than the stored snapshot is
 *   rejected as `stale_event`.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { IntegrationAuthContext } from "@/lib/integrations/integration-auth.server";

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return fallback;
}

export async function handleTraderBalanceUpdated(input: {
  auth: IntegrationAuthContext;
  body: Record<string, unknown>;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const { auth, body } = input;
  const traderExternalId = str(body["trader_external_id"]) ?? str(body["trader_id"]);
  const asOf = str(body["as_of"]);

  if (!traderExternalId || !asOf) {
    return { status: 400, payload: { error: "invalid_trader_balance_updated" } };
  }
  const asOfTime = new Date(asOf).getTime();
  if (Number.isNaN(asOfTime)) {
    return { status: 400, payload: { error: "invalid_trader_balance_updated" } };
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

  const { data: existing } = await (supabaseAdmin as any)
    .from("integration_merchant_balances")
    .select("as_of")
    .eq("user_id", auth.userId)
    .eq("app_slug", auth.appSlug)
    .eq("installation_id", auth.installationId)
    .eq("environment", auth.environment)
    .eq("merchant_id", merchantId)
    .maybeSingle();

  if (existing) {
    const storedTime = new Date((existing as { as_of: string }).as_of).getTime();
    if (asOfTime < storedTime) {
      return { status: 409, payload: { error: "stale_event" } };
    }
  }

  const row = {
    user_id: auth.userId,
    app_slug: auth.appSlug,
    installation_id: auth.installationId,
    environment: auth.environment,
    merchant_id: merchantId,
    available: num(body["available"]),
    reserved: num(body["reserved"]),
    invested: num(body["invested"]),
    free_inventory_value: num(body["free_inventory_value"]),
    realized_profit: num(body["realized_profit"]),
    realized_loss: num(body["realized_loss"]),
    currency: str(body["currency"]) ?? "EGP",
    as_of: new Date(asOfTime).toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { error } = await (supabaseAdmin as any)
    .from("integration_merchant_balances")
    .upsert(row, {
      onConflict: "user_id,app_slug,installation_id,environment,merchant_id",
    });
  if (error) {
    return { status: 500, payload: { error: "balance_upsert_failed" } };
  }

  return { status: 200, payload: { merchant_id: merchantId, as_of: row.as_of } };
}
