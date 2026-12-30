import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";

const KASSEBNI = "kassebni";

export const getKassebniDataFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = context.supabase as any;
    const scoped = (table: string, columns: string) =>
      db.from(table).select(columns).eq("user_id", context.userId).eq("app_slug", KASSEBNI);

    const [
      merchants,
      balances,
      commissions,
      commissionSummary,
      inventoryBalances,
      inventoryLedger,
      assignments,
      inbox,
      outbox,
      installations,
      products,
      variants,
      orders,
    ] = await Promise.all([
      scoped("integration_merchants", "id,user_id,app_slug,installation_id,environment,trader_external_id,code,name,phone,email,status,beneficiary_id,updated_at").order("updated_at", { ascending: false }),
      scoped("integration_merchant_balances", "id,user_id,app_slug,installation_id,environment,merchant_id,available,reserved,invested,free_inventory_value,realized_profit,realized_loss,currency,as_of,updated_at").order("updated_at", { ascending: false }),
      scoped("integration_commissions", "id,user_id,app_slug,installation_id,environment,external_fee_id,merchant_id,order_id,amount,status,currency,occurred_at,reversed_at,updated_at").order("occurred_at", { ascending: false }).limit(200),
      scoped("integration_commission_summary", "user_id,app_slug,installation_id,environment,merchant_id,accrued_total,reversed_total,net_commission,entries_count"),
      scoped("merchant_inventory_balances", "user_id,app_slug,installation_id,environment,merchant_id,product_id,variant_id,location_code,remaining_qty"),
      scoped("merchant_inventory_ledger", "id,user_id,app_slug,installation_id,environment,idempotency_key,merchant_id,product_id,variant_id,location_code,event_type,delta_qty,unit_cost,reference_order_id,occurred_at,created_at").order("occurred_at", { ascending: false }).limit(200),
      scoped("order_merchant_assignments", "id,user_id,order_id,merchant_id,app_slug,installation_id,environment,assigned_at").order("assigned_at", { ascending: false }).limit(200),
      scoped("integration_inbox_events", "id,event_type,environment,installation_id,event_key,order_id,result,created_at,updated_at").order("updated_at", { ascending: false }).limit(50),
      scoped("integration_outbox_events", "id,event_type,status,attempts,last_error,delivered_at,next_attempt_at,aggregate_id,environment,installation_id,updated_at").order("updated_at", { ascending: false }).limit(50),
      db.from("integration_installations").select("installation_id,environment,status,scopes,updated_at,integration_apps!inner(slug)").eq("user_id", context.userId).eq("integration_apps.slug", KASSEBNI).order("updated_at", { ascending: false }).limit(50),
      db.from("products").select("id,name").eq("user_id", context.userId),
      db.from("product_variants").select("id,name").eq("user_id", context.userId),
      db.from("orders").select("id,status,return_state,total_amount,shipping_cost,modrator_order_id,updated_at").eq("user_id", context.userId),
    ]);

    if ([merchants, balances, commissions, commissionSummary, inventoryBalances, inventoryLedger, assignments, inbox, outbox, installations, products, variants, orders].some((result) => result.error)) {
      throw new Error("kassebni_data_unavailable");
    }

    return {
      merchants: merchants.data ?? [],
      balances: balances.data ?? [],
      commissions: commissions.data ?? [],
      commissionSummary: commissionSummary.data ?? [],
      inventoryBalances: inventoryBalances.data ?? [],
      inventoryLedger: inventoryLedger.data ?? [],
      assignments: assignments.data ?? [],
      inbox: inbox.data ?? [],
      outbox: outbox.data ?? [],
      installations: installations.data ?? [],
      products: products.data ?? [],
      variants: variants.data ?? [],
      orders: orders.data ?? [],
    };
  });

export const syncAllIntegrationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { dispatchModratorOutbox } = await import("./modrator-dispatcher.server");
    const { dispatchAllIntegrationOutboxEvents } = await import("./integration-dispatcher.server");
    let modrator: Json;
    let apps: Json = {};
    try {
      modrator = (await dispatchModratorOutbox(context.userId, 50)) as Json;
    } catch (error) {
      modrator = { error: error instanceof Error ? error.message : "sync_failed" };
    }
    try {
      apps = (await dispatchAllIntegrationOutboxEvents({ userId: context.userId, limit: 50 })) as Json;
    } catch (error) {
      apps = { error: error instanceof Error ? error.message : "sync_failed" };
    }
    return { modrator, apps, checkedAt: new Date().toISOString() };
  });
