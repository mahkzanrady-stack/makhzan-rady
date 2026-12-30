import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
export { orderDisplayCode, orderCopyValue } from "@/lib/order-display";

export const ORDER_STATUS: Record<string, string> = {
  new: "جديد",
  confirmed: "مؤكد",
  review: "قيد المراجعة",
  postponed: "مؤجل",
  assigned: "مسند لمندوب",
  received: "تم الاستلام (بعهدة المندوب)",
  partially_delivered: "تسليم جزئي",
  delivered: "تم التسليم",
  returned_partial: "مرتجع جزئي",
  returned_full: "مرتجع كلي",
  cancelled: "ملغي",
  redispatch: "إعادة التشغيل",
};
export const SETTLE_STATUS: Record<string, string> = {
  not_due: "غير مستحق للتقفيل",
  due: "مستحق للتقفيل",
  held: "محجوز — بانتظار استلام مرتجع",
  closed: "مغلق / تمت تسويته",
};
export const AGENT_KIND: Record<string, string> = { individual: "مندوب فردي", company: "شركة شحن" };
export const LEDGER_TYPE: Record<string, string> = {
  delivery_net: "صافي عملية توصيل",
  sender_shipping: "شحن على الراسل",
  receipt_value: "قيمة طلب (نموذج قديم)",
  receipt_shipping: "شحن طلب (نموذج قديم)",
  return_value: "قيمة مرتجع",
  return_shipping: "شحن مرتجع (نموذج قديم)",
  payment_in: "إضافة رصيد",
  payment_out: "تسوية رصيد",
  discount: "خصم",
  penalty: "غرامة",
  adjustment: "تعديل",
  settlement: "تسوية أخرى",
};

export const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

/** يرسل طلب معالجة outbox الحالي دون جعل نجاح العملية المحلية معتمداً على Modrator. */
export async function dispatchPendingModratorEvents() {
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  if (!token) return;
  await fetch("/api/public/integrations/modrator/dispatch", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined);
}

/** كل عمليات دفتر تمر من دوال القاعدة الذرّية — لا كتابة مباشرة في الجداول */
export async function dafterRpc<T = unknown>(fn: string, args: Record<string, unknown>) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.rpc as any)(fn, args);
  if (error) {
    // الرسالة الحقيقية من قاعدة البيانات (مثال: المبلغ أكبر من المستحق / لا يوجد ما يُقفَّل)
    const msg = [error.message, error.details, error.hint].filter(Boolean).join(" — ");
    toast.error(msg || `رفضت قاعدة البيانات العملية (${error.code ?? "بدون كود"})`);
    throw error;
  }
  // Status changes enqueue an outbox event in Postgres. Dispatch asynchronously so a temporary Modrator outage never rolls back the local operation.
  void dispatchPendingModratorEvents();
  return data as T;
}

/** بعد أي عملية: تحديث كل ما يعتمد على نفس البيانات في Dafter */
export function useRefreshAll() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type Agent = {
  id: string;
  name: string;
  kind: string;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
};
export type Governorate = {
  id: string;
  name: string;
  is_active: boolean;
  sync_version: number;
  updated_at: string;
};
export type Zone = {
  id: string;
  name: string;
  notes: string | null;
  is_active: boolean;
  governorate_id: string | null;
  sync_version: number;
  updated_at: string;
  governorate?: Pick<
    Governorate,
    "id" | "name" | "is_active" | "sync_version" | "updated_at"
  > | null;
};
export type Order = {
  id: string;
  order_no: number;
  order_reference: string | null;
  beneficiary_id: string;
  zone_id: string | null;
  agent_id: string | null;
  status: string;
  settlement_status: string;
  is_postponed: boolean;
  postponed_until: string | null;
  address: string | null;
  notes: string | null;
  total_amount: number;
  shipping_cost: number;
  shipping_cost_confirmed?: boolean;
  occurred_at: string;
  return_state?: string;
  merchant_id: string | null;
  modrator_order_id: string | null;
  dispatch_status?: "send_succeeded" | "send_failed" | "update_succeeded" | "update_failed" | null;
  dispatch_app?: string | null;
  dispatch_at?: string | null;
  customer_governorate?: string | null;
  customer_region?: string | null;
  beneficiaries?: {
    name: string;
    phone?: string | null;
    alternate_phone?: string | null;
    city?: string | null;
    landmark?: string | null;
  } | null;
  order_items?: Array<{
    quantity: number;
    products?: { name: string } | null;
  }> | null;
  merchant?: { name: string } | null;
  delivery_zones?: { name: string } | null;
  agents?: { name: string } | null;
};
export type BeneficiaryOption = {
  id: string;
  name: string;
  phone: string | null;
  alternate_phone: string | null;
  city: string | null;
  landmark: string | null;
};
export type ProductVariantOption = { id: string; name: string; sale_price: number | null };
export type ProductOption = {
  id: string;
  name: string;
  sale_price: number | null;
  purchase_price: number;
  variants: ProductVariantOption[];
};
export type ItemProgress = {
  order_item_id: string;
  order_id: string;
  product_id: string;
  quantity: number;
  unit_price: number;
  received_qty: number;
  delivered_qty: number;
  returned_custody_qty: number;
  returned_delivered_qty: number;
};

export function useAgents() {
  return useQuery({
    queryKey: ["agents"],
    queryFn: async () => {
      const [{ data, error }, { data: bal }] = await Promise.all([
        db.from("agents").select("*").order("name"),
        db.from("agent_balances").select("agent_id, balance"),
      ]);
      if (error) throw error;
      const m = new Map<string, number>(
        (bal ?? []).map((b: { agent_id: string; balance: number }) => [
          b.agent_id,
          Number(b.balance),
        ]),
      );
      return ((data ?? []) as Agent[]).map((a) => ({ ...a, balance: m.get(a.id) ?? 0 }));
    },
  });
}

export function useZones() {
  return useQuery({
    queryKey: ["delivery_zones"],
    queryFn: async () => {
      const { data, error } = await db
        .from("delivery_zones")
        .select(
          "*, governorate:governorates!delivery_zones_governorate_id_fkey(id,name,is_active,sync_version,updated_at)",
        )
        .order("name");
      if (error) throw error;
      return (data ?? []) as Zone[];
    },
  });
}

export function useGovernorates() {
  return useQuery({
    queryKey: ["governorates"],
    queryFn: async () => {
      const { data, error } = await db
        .from("governorates")
        .select("id,name,is_active,sync_version,updated_at")
        .order("name");
      if (error) throw error;
      return (data ?? []) as Governorate[];
    },
  });
}

export function useOrders() {
  return useQuery({
    queryKey: ["orders"],
    queryFn: async () => {
      const { data, error } = await db
        .from("orders")
        .select(
          "*, beneficiaries!orders_beneficiary_id_fkey(name, phone, alternate_phone, city, landmark), merchant:beneficiaries!orders_merchant_id_fkey(name), delivery_zones(name), agents(name), order_items(quantity, products(name))",
        )
        .order("order_no", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as Order[];
    },
  });
}

export function useProgress(orderIds: string[]) {
  return useQuery({
    queryKey: ["order_item_progress", orderIds.slice().sort().join(",")],
    enabled: orderIds.length > 0,
    queryFn: async () => {
      const { data, error } = await db
        .from("order_item_progress")
        .select("*")
        .in("order_id", orderIds);
      if (error) throw error;
      return (data ?? []) as ItemProgress[];
    },
  });
}

export function useProductNames() {
  return useQuery({
    queryKey: ["products", "names"],
    queryFn: async () => {
      const { data, error } = await db.from("products").select("id, name, sale_price");
      if (error) throw error;
      return new Map<string, { name: string; sale_price: number | null }>(
        (data ?? []).map((p: { id: string; name: string; sale_price: number | null }) => [p.id, p]),
      );
    },
  });
}

/** اتجاه الرصيد: موجب = على المندوب لنا، سالب = له عندنا */
export function balanceLabel(n: number) {
  if (Math.abs(n) < 0.005) return "متزن (صفر)";
  return n > 0 ? "عليه" : "له";
}

export type Rate = {
  id: string;
  agent_id: string;
  zone_id: string;
  amount: number;
  valid_from: string;
  valid_to: string | null;
};
export function useRates() {
  return useQuery({
    queryKey: ["shipping_rates"],
    queryFn: async () => {
      const { data, error } = await db
        .from("shipping_rates")
        .select("*")
        .order("valid_from", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Rate[];
    },
  });
}
/** التعريفة السارية الآن لـ (مندوب + منطقة) */
export function currentRate(rates: Rate[] | undefined, agentId: string, zoneId: string | null) {
  if (!zoneId) return undefined;
  const now = Date.now();
  return (rates ?? []).find(
    (r) =>
      r.agent_id === agentId &&
      r.zone_id === zoneId &&
      new Date(r.valid_from).getTime() <= now &&
      (!r.valid_to || new Date(r.valid_to).getTime() > now),
  );
}
export function useBeneficiaryList() {
  return useQuery({
    queryKey: ["beneficiaries", "list"],
    queryFn: async () => {
      const { data, error } = await db
        .from("beneficiaries")
        .select("id, name, phone, alternate_phone, city, landmark")
        .eq("kind", "customer")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as BeneficiaryOption[];
    },
  });
}
export type MerchantOption = { id: string; name: string; phone: string | null };
export function useMerchantList() {
  return useQuery({
    queryKey: ["beneficiaries", "suppliers"],
    queryFn: async () => {
      const { data, error } = await db
        .from("beneficiaries")
        .select("id, name, phone")
        .eq("kind", "supplier")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as MerchantOption[];
    },
  });
}

export function useProductList() {
  return useQuery({
    queryKey: ["products", "list"],
    queryFn: async () => {
      const [{ data: products, error: productError }, { data: variants, error: variantError }] =
        await Promise.all([
          db.from("products").select("id, name, sale_price, purchase_price").order("name"),
          db
            .from("product_variants")
            .select("id, product_id, name, sale_price")
            .eq("is_active", true)
            .order("name"),
        ]);
      if (productError) throw productError;
      if (variantError) throw variantError;
      const variantsByProduct = new Map<string, ProductVariantOption[]>();
      for (const variant of variants ?? []) {
        const entries = variantsByProduct.get(variant.product_id) ?? [];
        entries.push({ id: variant.id, name: variant.name, sale_price: variant.sale_price });
        variantsByProduct.set(variant.product_id, entries);
      }
      return (products ?? []).map((product: Omit<ProductOption, "variants">) => ({
        ...product,
        variants: variantsByProduct.get(product.id) ?? [],
      })) as ProductOption[];
    },
  });
}
export const selectCls =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export const RETURN_STATE: Record<string, string> = {
  none: "",
  pending_full: "مرتجع لم يتم استلامه",
  pending_partial: "مرتجع جزئي لم يتم استلامه",
};
