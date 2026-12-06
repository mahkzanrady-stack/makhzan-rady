import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export const ORDER_STATUS: Record<string, string> = {
  new: "جديد",
  postponed: "مؤجل",
  assigned: "مسند لمندوب",
  received: "تم الاستلام (بعهدة المندوب)",
  partially_delivered: "تسليم جزئي",
  delivered: "تم التسليم",
  returned_partial: "مرتجع جزئي",
  returned_full: "مرتجع كلي",
  cancelled: "ملغي",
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
  return data as T;
}

/** بعد أي عملية: تحديث كل ما يعتمد على نفس البيانات في Dafter */
export function useRefreshAll() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type Agent = { id: string; name: string; kind: string; phone: string | null; notes: string | null; is_active: boolean };
export type Zone = { id: string; name: string; notes: string | null; is_active: boolean };
export type Order = {
  id: string; order_no: number; beneficiary_id: string; zone_id: string; agent_id: string | null;
  status: string; settlement_status: string; is_postponed: boolean; postponed_until: string | null;
  address: string | null; notes: string | null; total_amount: number; occurred_at: string; return_state?: string;
  beneficiaries?: { name: string; phone?: string | null } | null; delivery_zones?: { name: string } | null; agents?: { name: string } | null;
};
export type ItemProgress = {
  order_item_id: string; order_id: string; product_id: string; quantity: number; unit_price: number;
  received_qty: number; delivered_qty: number; returned_custody_qty: number; returned_delivered_qty: number;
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
      const m = new Map<string, number>((bal ?? []).map((b: { agent_id: string; balance: number }) => [b.agent_id, Number(b.balance)]));
      return ((data ?? []) as Agent[]).map((a) => ({ ...a, balance: m.get(a.id) ?? 0 }));
    },
  });
}

export function useZones() {
  return useQuery({
    queryKey: ["delivery_zones"],
    queryFn: async () => {
      const { data, error } = await db.from("delivery_zones").select("*").order("name");
      if (error) throw error;
      return (data ?? []) as Zone[];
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
          "*, beneficiaries!orders_beneficiary_id_fkey(name, phone), delivery_zones(name), agents(name)",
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
      const { data, error } = await db.from("order_item_progress").select("*").in("order_id", orderIds);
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

export type Rate = { id: string; agent_id: string; zone_id: string; amount: number; valid_from: string; valid_to: string | null };
export function useRates() {
  return useQuery({
    queryKey: ["shipping_rates"],
    queryFn: async () => {
      const { data, error } = await db.from("shipping_rates").select("*").order("valid_from", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Rate[];
    },
  });
}
/** التعريفة السارية الآن لـ (مندوب + منطقة) */
export function currentRate(rates: Rate[] | undefined, agentId: string, zoneId: string) {
  const now = Date.now();
  return (rates ?? []).find(
    (r) => r.agent_id === agentId && r.zone_id === zoneId && new Date(r.valid_from).getTime() <= now && (!r.valid_to || new Date(r.valid_to).getTime() > now),
  );
}
export function useBeneficiaryList() {
  return useQuery({
    queryKey: ["beneficiaries", "list"],
    queryFn: async () => {
      const { data, error } = await db.from("beneficiaries").select("id, name, phone").order("name");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; phone: string | null }[];
    },
  });
}
export function useProductList() {
  return useQuery({
    queryKey: ["products", "list"],
    queryFn: async () => {
      const { data, error } = await db.from("products").select("id, name, sale_price").order("name");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; sale_price: number | null }[];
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
