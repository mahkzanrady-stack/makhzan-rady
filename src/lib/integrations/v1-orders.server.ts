/**
 * v1 orders read model.
 * Canonical status comes exclusively from the DB function
 * `get_order_canonical_status(p_status, p_return_state)` (11 values) —
 * there is no local mirror of the mapping. When a `status` filter is
 * present, candidates are pre-filtered in the DB, resolved through the
 * RPC, filtered exactly, and only then paginated, so `total` and page
 * contents stay correct for `return_state` overrides
 * (`pending_full` / `pending_partial`).
 * Operating cost comes from `order_operating_costs` when present.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type V1OrderItem = {
  modrator_product_id: string | null;
  modrator_variant_id: string | null;
  dafter_product_id: string;
  dafter_variant_id: string | null;
  quantity: number;
  unit_price: number | null;
};

export type V1Order = {
  dafter_order_id: string;
  dafter_order_no: number;
  order_no: number;
  order_reference: string | null;
  modrator_order_id: string | null;
  canonical_status: string | null;
  dafter_status: string;
  shipping_cost: number | null;
  shipping_cost_confirmed: boolean;
  operating_cost: {
    expected_total: number;
    actual_total: number;
    total_operating_cost: number;
    is_confirmed: boolean;
    currency: string;
    breakdown: Record<string, number>;
    version: number;
  } | null;
  items: V1OrderItem[];
  updated_at: string;
};

type OrderRow = {
  id: string;
  order_no: number;
  order_reference: string | null;
  modrator_order_id: string | null;
  status: string;
  return_state: string | null;
  shipping_cost: number | null;
  shipping_cost_confirmed: boolean | null;
  updated_at: string;
};

const ORDER_COLUMNS =
  "id, order_no, order_reference, modrator_order_id, status, return_state, shipping_cost, shipping_cost_confirmed, updated_at";

/**
 * Resolve canonical statuses through the DB source of truth
 * (`get_order_canonical_status`). Never map locally.
 */
async function resolveCanonicalStatuses(
  rows: OrderRow[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  await Promise.all(
    rows.map(async (r) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabaseAdmin as any).rpc(
        "get_order_canonical_status",
        { p_status: r.status, p_return_state: r.return_state ?? null },
      );
      if (error) throw new Error("v1_orders_canonical_status_failed");
      out.set(r.id, (data as string | null) ?? null);
    }),
  );
  return out;
}

/** Reverse of the fixed 1:1 table: canonical -> Dafter statuses (DB pre-filter only). */
export function canonicalToDafterStatuses(canonical: string): string[] {
  const reverse: Record<string, string[]> = {
    pending: ["new"],
    confirmed: ["confirmed"],
    review: ["review"],
    deferred: ["postponed"],
    shipped: ["assigned", "received"],
    delivered: ["delivered"],
    partially_delivered: ["partially_delivered"],
    partially_returned: ["returned_partial"],
    returned: ["returned_full"],
    cancelled: ["cancelled"],
    redispatch: ["redispatch"],
  };
  return reverse[canonical] ?? [];
}

/**
 * `return_state` values whose override makes ANY base status resolve to
 * the given canonical value (pending_full -> returned,
 * pending_partial -> partially_returned). Null for other canonicals.
 */
function pendingReturnStateForCanonical(canonical: string): string | null {
  if (canonical === "returned") return "pending_full";
  if (canonical === "partially_returned") return "pending_partial";
  return null;
}

export async function listV1Orders(input: {
  userId: string;
  updatedSince?: string | null;
  status?: string | null;
  limit: number;
  offset: number;
}): Promise<{ orders: V1Order[]; total: number }> {
  let pageRows: OrderRow[];
  let canonicalById: Map<string, string | null>;
  let total: number;

  if (!input.status) {
    let query = supabaseAdmin
      .from("orders")
      .select(ORDER_COLUMNS, { count: "exact" })
      .eq("user_id", input.userId)
      .order("updated_at", { ascending: false })
      .range(input.offset, input.offset + input.limit - 1);
    if (input.updatedSince) {
      query = query.gte("updated_at", input.updatedSince);
    }
    const { data, count, error } = await query;
    if (error) throw new Error("v1_orders_list_failed");
    pageRows = (data ?? []) as OrderRow[];
    total = count ?? pageRows.length;
    canonicalById = await resolveCanonicalStatuses(pageRows);
  } else {
    const directStatuses = canonicalToDafterStatuses(input.status);
    const pendingReturnState = pendingReturnStateForCanonical(input.status);
    if (directStatuses.length === 0 && !pendingReturnState) {
      return { orders: [], total: 0 };
    }

    // Fetch ALL candidates first (direct statuses + pending-return
    // overrides), resolve exact canonical values via RPC, filter, and
    // only then paginate — so `total` and page size are exact.
    const candidateById = new Map<string, OrderRow>();
    const collect = (rows: OrderRow[]) => {
      for (const r of rows) candidateById.set(r.id, r);
    };

    if (directStatuses.length > 0) {
      let directQuery = supabaseAdmin
        .from("orders")
        .select(ORDER_COLUMNS)
        .eq("user_id", input.userId)
        .in("status", directStatuses as never)
        .order("updated_at", { ascending: false });
      if (input.updatedSince) {
        directQuery = directQuery.gte("updated_at", input.updatedSince);
      }
      const { data, error } = await directQuery;
      if (error) throw new Error("v1_orders_list_failed");
      collect((data ?? []) as OrderRow[]);
    }

    if (pendingReturnState) {
      let pendingQuery = supabaseAdmin
        .from("orders")
        .select(ORDER_COLUMNS)
        .eq("user_id", input.userId)
        .eq("return_state", pendingReturnState as never)
        .order("updated_at", { ascending: false });
      if (input.updatedSince) {
        pendingQuery = pendingQuery.gte("updated_at", input.updatedSince);
      }
      const { data, error } = await pendingQuery;
      if (error) throw new Error("v1_orders_list_failed");
      collect((data ?? []) as OrderRow[]);
    }

    const candidates = [...candidateById.values()].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at),
    );
    const allCanonical = await resolveCanonicalStatuses(candidates);
    const filtered = candidates.filter((r) => allCanonical.get(r.id) === input.status);
    total = filtered.length;
    pageRows = filtered.slice(input.offset, input.offset + input.limit);
    canonicalById = new Map(pageRows.map((r) => [r.id, allCanonical.get(r.id) ?? null]));
  }

  const filtered = pageRows;
  const orderIds = filtered.map((r) => r.id);

  const itemsByOrder = new Map<string, V1OrderItem[]>();
  const costsByOrder = new Map<string, V1Order["operating_cost"]>();

  if (orderIds.length > 0) {
    const { data: itemsData } = await supabaseAdmin
      .from("order_items")
      .select("order_id, product_id, variant_id, quantity, unit_price, products(modrator_product_id), product_variants(modrator_variant_id)")
      .eq("user_id", input.userId)
      .in("order_id", orderIds);
    for (const item of (itemsData ?? []) as Array<Record<string, unknown>>) {
      const orderId = String(item["order_id"]);
      const product = (item["products"] ?? null) as { modrator_product_id: string | null } | null;
      const variant = (item["product_variants"] ?? null) as { modrator_variant_id: string | null } | null;
      const list = itemsByOrder.get(orderId) ?? [];
      list.push({
        modrator_product_id: product?.modrator_product_id ?? null,
        modrator_variant_id: variant?.modrator_variant_id ?? null,
        dafter_product_id: String(item["product_id"]),
        dafter_variant_id: item["variant_id"] ? String(item["variant_id"]) : null,
        quantity: Number(item["quantity"] ?? 0),
        unit_price: item["unit_price"] != null ? Number(item["unit_price"]) : null,
      });
      itemsByOrder.set(orderId, list);
    }

    const { data: costsData } = await (supabaseAdmin as any)
      .from("order_operating_costs")
      .select("order_id, expected_total, actual_total, is_confirmed, currency, breakdown, version")
      .eq("user_id", input.userId)
      .in("order_id", orderIds);
    for (const cost of (costsData ?? []) as Array<Record<string, unknown>>) {
      costsByOrder.set(String(cost["order_id"]), {
        expected_total: Number(cost["expected_total"] ?? 0),
        actual_total: Number(cost["actual_total"] ?? 0),
        total_operating_cost: Number(cost["actual_total"] ?? 0),
        is_confirmed: Boolean(cost["is_confirmed"]),
        currency: String(cost["currency"] ?? "EGP"),
        breakdown: (cost["breakdown"] ?? {}) as Record<string, number>,
        version: Number(cost["version"] ?? 1),
      });
    }
  }

  const orders: V1Order[] = filtered.map((r) => ({
    dafter_order_id: r.id,
    dafter_order_no: Number(r.order_no),
    order_no: Number(r.order_no),
    order_reference: r.order_reference,
    modrator_order_id: r.modrator_order_id,
    canonical_status: canonicalById.get(r.id) ?? null,
    dafter_status: r.status,
    shipping_cost: r.shipping_cost != null ? Number(r.shipping_cost) : null,
    shipping_cost_confirmed: Boolean(r.shipping_cost_confirmed),
    operating_cost: costsByOrder.get(r.id) ?? null,
    items: itemsByOrder.get(r.id) ?? [],
    updated_at: r.updated_at,
  }));

  return { orders, total };
}
