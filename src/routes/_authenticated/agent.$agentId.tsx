import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { fmtEGP, fmtDate } from "@/lib/dafter";
import {
  AGENT_KIND, LEDGER_TYPE, ORDER_STATUS, RETURN_STATE, SETTLE_STATUS, balanceLabel, dafterRpc, newKey, selectCls, useAgents, useOrders, useProductNames, useRefreshAll,
} from "@/lib/delivery";

const HIST_SOURCE: Record<string, string> = { create_order: "إنشاء الطلب", system: "النظام", manual_return_state: "يدوي", return_received: "استلام مرتجع", order_action: "إجراء على الطلب", delivery: "تسليم", receipt: "استلام", closing: "تقفيل", return: "مرتجع" };
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AgentReturns } from "@/components/agent-returns";
import { AgentClosing } from "@/components/agent-closing";
import { AgentProfileSections } from "@/components/agent-profile-sections";

export const Route = createFileRoute("/_authenticated/agent/$agentId")({
  head: () => ({
    meta: [
      { title: "كشف حساب المندوب | dafter" },
      { name: "description", content: "كشف حساب المندوب/شركة الشحن: الرصيد، العهدة، الحركات، الاستلامات، المرتجعات والتقفيلات." },
      { property: "og:title", content: "كشف حساب المندوب | dafter" },
      { property: "og:description", content: "كشف حساب المندوب/شركة الشحن بالتفصيل." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AgentAccount,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type LedgerRow = {
  id: string; entry_type: string; amount: number; description: string | null; occurred_at: string;
  order_id: string | null; receipt_id: string | null; return_id: string | null; payment_id: string | null; adjustment_id: string | null; closing_id: string | null;
};

function useAgentData(agentId: string) {
  return useQuery({
    queryKey: ["agent_account", agentId],
    queryFn: async () => {
      const [led, rec, ret, clo, cus, pay, adj, itm, ror, rit, dlv, rat, his] = await Promise.all([
        db.from("agent_ledger").select("*, agent_payments!agent_ledger_payment_id_fkey(notes)").eq("agent_id", agentId).is("superseded_at", null).order("occurred_at", { ascending: true }),
        db.from("agent_receipts").select("*").eq("agent_id", agentId).order("occurred_at", { ascending: false }),
        db.from("order_returns").select("*, orders(order_no, order_reference)").eq("agent_id", agentId).order("occurred_at", { ascending: false }),
        db.from("agent_closings").select("*").eq("agent_id", agentId).order("occurred_at", { ascending: false }),
        db.from("inventory_agent_custody").select("product_id, qty").eq("agent_id", agentId),
        db.from("agent_payments").select("id, payment_no").eq("agent_id", agentId),
        db.from("agent_adjustments").select("id, adjustment_no").eq("agent_id", agentId),
        db.from("order_items").select("id, order_id, product_id, quantity, orders!inner(agent_id)").eq("orders.agent_id", agentId).limit(10000),
        db.from("agent_receipt_orders").select("receipt_id, order_id, order_value, pieces, shipping_amount, agent_receipts!inner(agent_id)").eq("agent_receipts.agent_id", agentId).limit(10000),
        db.from("agent_receipt_items").select("receipt_id, order_id, product_id, quantity, value, agent_receipts!inner(agent_id)").eq("agent_receipts.agent_id", agentId).limit(10000),
        db
          .from("order_deliveries")
          .select(
            "*, orders(order_no, order_reference, beneficiaries!orders_beneficiary_id_fkey(name)), " +
              "order_delivery_items(order_item_id, quantity, value)",
          )
          .eq("agent_id", agentId)
          .order("occurred_at", { ascending: false }),
        db.from("shipping_rates").select("*, delivery_zones(name)").eq("agent_id", agentId).order("valid_from", { ascending: false }),
        db.from("order_status_history").select("*, orders!inner(order_no, order_reference, agent_id)").eq("orders.agent_id", agentId).order("created_at", { ascending: false }).limit(2000),
      ]);
      for (const r of [led, rec, ret, clo, cus, pay, adj, dlv]) if (r.error) throw r.error;
      const custody = new Map<string, number>();
      for (const c of cus.data ?? []) custody.set(c.product_id, Number(c.qty));
      return {
        ledger: (led.data ?? []) as LedgerRow[],
        payments: (pay.data ?? []) as { id: string; payment_no: number }[], adjustments: (adj.data ?? []) as { id: string; adjustment_no: number }[],
        items: (itm.data ?? []) as { id: string; order_id: string; product_id: string; quantity: number }[],
        receiptOrders: (ror.data ?? []) as { receipt_id: string; order_id: string; order_value: number; pieces: number; shipping_amount: number }[],
        receiptItems: (rit.data ?? []) as { receipt_id: string; order_id: string; product_id: string; quantity: number; value: number }[],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        deliveries: (dlv.data ?? []) as any[],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rates: (rat.data ?? []) as any[],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        history: (his.data ?? []) as any[],
        receipts: rec.data ?? [], returns: ret.data ?? [], closings: clo.data ?? [],
        custody: [...custody.entries()].filter(([, q]) => Math.abs(q) > 0.0001),
      };
    },
  });
}

function AgentAccount() {
  const { agentId } = Route.useParams();
  const { data: agents } = useAgents();
  const { data: orders, error: ordersError } = useOrders();
  const { data: products } = useProductNames();
  const { data, error: agentDataError } = useAgentData(agentId);
  const refresh = useRefreshAll();
  const agent = agents?.find((a) => a.id === agentId);
  const myOrders = (orders ?? []).filter((o) => o.agent_id === agentId);
  const orderNo = (id: string | null) => (id ? orders?.find((o) => o.id === id)?.order_no : undefined);

  // نموذج حركة مالية مستقلة
  const [kind, setKind] = useState("payment_from");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [relOrder, setRelOrder] = useState("");
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newKey());

  async function submitMove() {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { toast.error("اكتب مبلغًا صحيحًا أكبر من صفر"); return; }
    const isPay = kind.startsWith("payment");
    if (!isPay && !reason.trim()) { toast.error("السبب مطلوب للخصم/الغرامة/التعديل/التسوية"); return; }
    const isSettle = kind.startsWith("settlement");
    setBusy(true);
    try {
      if (isPay) {
        await dafterRpc("dafter_agent_payment", {
          p_agent_id: agentId, p_direction: kind === "payment_from" ? "from_agent" : "to_agent", p_amount: amt,
          p_idempotency_key: keyRef.current, p_order_id: relOrder || null, p_notes: reason || null,
        });
      } else {
        await dafterRpc("dafter_agent_adjustment", {
          p_agent_id: agentId, p_kind: isSettle ? "settlement" : kind, p_amount: kind === "settlement_minus" ? -amt : amt, p_reason: reason.trim(),
          p_idempotency_key: keyRef.current, p_order_id: relOrder || null, p_notes: null,
        });
      }
      toast.success("تم تسجيل الحركة");
      keyRef.current = newKey();
      setAmount(""); setReason(""); setRelOrder("");
      refresh();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  let running = 0;
  const ledgerRows = (data?.ledger ?? []).map((l) => ({ ...l, running: (running += Number(l.amount)) }));
  // الرصيد من قاعدة البيانات فقط (agent_balances) — لا حساب بديل في الواجهة
  const balance = Number(agent?.balance ?? 0);
  const on = ledgerRows.filter((l) => l.amount > 0).reduce((s, l) => s + Number(l.amount), 0);
  const off = ledgerRows.filter((l) => l.amount < 0).reduce((s, l) => s - Number(l.amount), 0);

  const source = (l: LedgerRow) => {
    const parts: string[] = [];
    if (l.order_id) parts.push(`طلب #${orderNo(l.order_id) ?? "?"}`);
    if (l.receipt_id) parts.push(`استلام #${data?.receipts.find((r: { id: string }) => r.id === l.receipt_id)?.receipt_no ?? ""}`);
    if (l.return_id) parts.push(`مرتجع #${data?.returns.find((r: { id: string }) => r.id === l.return_id)?.return_no ?? ""}`);
    if (l.payment_id) parts.push(`دفعة #${data?.payments.find((r) => r.id === l.payment_id)?.payment_no ?? ""}`);
    if (l.adjustment_id) parts.push(`تسوية #${data?.adjustments.find((r) => r.id === l.adjustment_id)?.adjustment_no ?? ""}`);
    if (l.closing_id) parts.push(`تقفيل #${data?.closings.find((r: { id: string }) => r.id === l.closing_id)?.closing_no ?? ""}`);
    return parts.join(" · ") || "—";
  };

  if (!agent) return <p className="text-muted-foreground">جارٍ التحميل…</p>;

  const pName = (id: string) => products?.get(id)?.name ?? id;
  const itemProduct = new Map((data?.items ?? []).map((i) => [i.id, i.product_id]));
  // صفوف الطلبات بقيم مقروءة من سجلات قاعدة البيانات (دفتر المندوب، الاستلامات، المرتجعات)
  const orderRows = myOrders.map((o) => {
    const led = ledgerRows.filter((l) => l.order_id === o.id);
    const last = [(o as { updated_at?: string }).updated_at, ...led.map((l) => l.occurred_at)].filter(Boolean).sort().pop();
    return {
      ...o,
      products: (data?.items ?? []).filter((i) => i.order_id === o.id).map((i) => `${pName(i.product_id)} × ${i.quantity}`).join("، "),
      shipping: (data?.receiptOrders ?? []).filter((r) => r.order_id === o.id).reduce((s, r) => s + Number(r.shipping_amount), 0),
      net: led.filter((l) => l.entry_type === "delivery_net").reduce((s, l) => s + Number(l.amount), 0),
      paid: -led.filter((l) => l.entry_type === "payment_in").reduce((s, l) => s + Number(l.amount), 0),
      remaining: led.reduce((s, l) => s + Number(l.amount), 0),
      returned: (data?.returns ?? []).filter((r: { order_id: string }) => r.order_id === o.id).reduce((s: number, r: { return_value: number }) => s + Number(r.return_value), 0),
      last_move: last,
    };
  });

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/agents" className="text-xs font-bold text-primary">→ كل المناديب</Link>
      {(agentDataError || ordersError) && (
        <p
          role="alert"
          className="rounded border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          تعذر تحميل بعض بيانات المندوب: {(agentDataError ?? ordersError)?.message}
        </p>
      )}
      <AgentProfileSections agent={agent} orders={orderRows} rates={data?.rates ?? []} ledger={data?.ledger ?? []} closings={data?.closings ?? []} />
    </div>
  );
}

type LedgerWithRunning = LedgerRow & { running: number };

function LedgerTable({ title, rows: all, types, source, showTypeFilter }: {
  title: string; rows: LedgerWithRunning[]; types?: string[]; source: (l: LedgerRow) => string; showTypeFilter?: boolean;
}) {
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [minV, setMinV] = useState("");
  const rows = all.slice().reverse().filter((l) =>
    (!types || types.includes(l.entry_type)) &&
    (!type || l.entry_type === type) &&
    (!from || String(l.occurred_at).slice(0, 10) >= from) &&
    (!to || String(l.occurred_at).slice(0, 10) <= to) &&
    (!minV || Math.abs(Number(l.amount)) >= Number(minV)) &&
    (!q || `${l.description ?? ""} ${source(l)} ${l.id}`.toLowerCase().includes(q.toLowerCase())));
  const total = rows.reduce((s, l) => s + Number(l.amount), 0);
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <p className="mb-2 text-xs text-muted-foreground">موجب = على المندوب لنا، سالب = له عندنا.</p>
        <div className="mb-3 grid gap-2 sm:grid-cols-5">
          <Input placeholder="بحث بالبيان أو رقم الطلب/المرتجع" value={q} onChange={(e) => setQ(e.target.value)} />
          {showTypeFilter ? (
            <select className={selectCls} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">كل الحركات</option>
              {Object.entries(LEDGER_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ) : <Input type="number" min={0} placeholder="أقل قيمة" value={minV} onChange={(e) => setMinV(e.target.value)} />}
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="من تاريخ" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="إلى تاريخ" />
          {showTypeFilter && <Input type="number" min={0} placeholder="أقل قيمة" value={minV} onChange={(e) => setMinV(e.target.value)} />}
        </div>
        <Table>
          <TableHeader><TableRow>
            <TableHead>التاريخ</TableHead><TableHead>النوع</TableHead><TableHead>البيان</TableHead><TableHead>المصدر</TableHead>
            <TableHead>عليه</TableHead><TableHead>له</TableHead><TableHead>الرصيد بعد الحركة</TableHead><TableHead>تصحيح</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((l) => (
              <TableRow key={l.id}>
                <TableCell>{fmtDate(l.occurred_at)}</TableCell>
                <TableCell>{LEDGER_TYPE[l.entry_type] ?? l.entry_type}</TableCell>
                <TableCell className="max-w-48 truncate">{l.description ?? "—"}</TableCell>
                <TableCell className="text-xs">{source(l)}</TableCell>
                <TableCell>{l.amount > 0 ? fmtEGP(l.amount) : ""}</TableCell>
                <TableCell>{l.amount < 0 ? fmtEGP(-l.amount) : ""}</TableCell>
                <TableCell>{fmtEGP(Math.abs(l.running))} <span className="text-xs text-muted-foreground">{balanceLabel(l.running)}</span></TableCell>
                <TableCell>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(l as any).reversal_of ? <span className="text-xs text-muted-foreground">قيد عكسي</span>
                    : all.some((x) => (x as any).reversal_of === l.id) ? <span className="text-xs text-muted-foreground">معكوس</span>
                    : REVERSIBLE.includes(l.entry_type) && !l.closing_id ? (
                      <ReverseButton label="عكس" confirm="سبب عكس هذا القيد؟" run={(reason) => dafterRpc("dafter_reverse_ledger_entry", { p_entry_id: l.id, p_reason: reason })} />
                    ) : null}
                </TableCell>
              </TableRow>
            ))}
            {!!rows.length && (
              <TableRow className="font-bold">
                <TableCell colSpan={4}>إجمالي المعروض ({rows.length} حركة)</TableCell>
                <TableCell>{total > 0 ? fmtEGP(total) : ""}</TableCell>
                <TableCell>{total < 0 ? fmtEGP(-total) : ""}</TableCell>
                <TableCell /><TableCell />
              </TableRow>
            )}
            {!rows.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">لا توجد حركات</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function OrdersTable({ rows: all }: { rows: any[] }) {
  const [q, setQ] = useState("");
  const [st, setSt] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const rows = all.filter((o) =>
    (!st || o.status === st) &&
    (!from || String(o.occurred_at).slice(0, 10) >= from) &&
    (!to || String(o.occurred_at).slice(0, 10) <= to) &&
    (!q || `${o.order_no} ${o.order_reference ?? ""} ${o.beneficiaries?.name ?? ""} ${o.id}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <Card>
      <CardContent className="overflow-x-auto pt-6">
        <div className="mb-3 grid gap-2 sm:grid-cols-4">
          <Input placeholder="بحث برقم الطلب أو المستفيد" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className={selectCls} value={st} onChange={(e) => setSt(e.target.value)}>
            <option value="">كل الحالات</option>
            {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="من تاريخ" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="إلى تاريخ" />
        </div>
        <Table>
          <TableHeader><TableRow><TableHead>رقم</TableHead><TableHead>التاريخ</TableHead><TableHead>المستفيد</TableHead><TableHead>المنطقة</TableHead><TableHead>المنتجات</TableHead><TableHead>قيمة المنتجات</TableHead><TableHead>الشحن</TableHead><TableHead>صافي التسليم</TableHead><TableHead>الحالة</TableHead><TableHead>التسوية</TableHead><TableHead>المدفوع</TableHead><TableHead>المتبقي</TableHead><TableHead>المرتجع</TableHead><TableHead>آخر حركة</TableHead><TableHead>Order ID</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((o) => (
              <TableRow key={o.id}>
                <TableCell>#{o.order_no}{o.order_reference ? <span className="block text-xs text-muted-foreground">مرجع: {o.order_reference}</span> : null}</TableCell><TableCell>{fmtDate(o.occurred_at)}</TableCell><TableCell>{o.beneficiaries?.name}</TableCell><TableCell>{o.delivery_zones?.name}</TableCell>
                <TableCell className="max-w-56 text-xs">{o.products || "—"}</TableCell>
                <TableCell>{fmtEGP(o.total_amount)}</TableCell><TableCell>{fmtEGP(o.shipping)}</TableCell><TableCell className="font-semibold">{fmtEGP(o.net)}</TableCell>
                <TableCell>{ORDER_STATUS[o.status]}{o.is_postponed ? " · مؤجل" : ""}</TableCell><TableCell>{SETTLE_STATUS[o.settlement_status]}</TableCell>
                <TableCell>{fmtEGP(o.paid)}</TableCell><TableCell>{fmtEGP(o.remaining)}</TableCell><TableCell>{fmtEGP(o.returned)}</TableCell>
                <TableCell>{o.last_move ? fmtDate(o.last_move) : "—"}</TableCell><TableCell className="font-mono text-[10px]">{o.id}</TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={14} className="text-center text-muted-foreground">لا توجد طلبات</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-bold">{value}</p></CardContent></Card>;
}
function MiniList({ title, rows }: { title: string; rows: [string, string, string][] }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.map(([id, a, b]) => <div key={id} className="rounded border p-2"><p className="font-medium">{a}</p><p className="text-xs text-muted-foreground">{b}</p></div>)}
        {!rows.length && <p className="text-muted-foreground">لا يوجد</p>}
      </CardContent>
    </Card>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function AgentInfo({ agent, rates }: { agent: any; rates: any[] }) {
  const labels: Record<string, string> = { id: "ID", name: "الاسم", kind: "النوع", phone: "الهاتف", is_active: "الحالة", notes: "ملاحظات", created_at: "تاريخ الإضافة", updated_at: "آخر تعديل", balance: "الرصيد" };
  const val = (k: string, v: unknown) =>
    k === "kind" ? AGENT_KIND[v as string] ?? String(v) : k === "is_active" ? (v ? "نشط" : "موقوف") : k.endsWith("_at") && v ? fmtDate(String(v)) : k === "balance" ? fmtEGP(Math.abs(Number(v))) + " — " + balanceLabel(Number(v)) : v == null || v === "" ? "—" : String(v);
  const active = rates.filter((r) => !r.valid_to);
  return (
    <div className="space-y-4">
      <Card><CardHeader><CardTitle className="text-base">البيانات الأساسية</CardTitle></CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          {Object.entries(agent).filter(([k]) => k !== "user_id").map(([k, v]) => (
            <div key={k} className="rounded border p-2"><p className="text-xs text-muted-foreground">{labels[k] ?? k}</p><p className="break-all font-medium">{val(k, v)}</p></div>
          ))}
        </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">المناطق وتعريفات الشحن ({active.length} منطقة فعّالة)</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table><TableHeader><TableRow><TableHead>المنطقة</TableHead><TableHead>التعريفة</TableHead><TableHead>من</TableHead><TableHead>إلى</TableHead><TableHead>الحالة</TableHead></TableRow></TableHeader>
            <TableBody>
              {rates.map((r) => <TableRow key={r.id}><TableCell>{r.delivery_zones?.name ?? r.zone_id}</TableCell><TableCell>{fmtEGP(r.amount)}</TableCell><TableCell>{fmtDate(r.valid_from)}</TableCell><TableCell>{r.valid_to ? fmtDate(r.valid_to) : "—"}</TableCell><TableCell>{r.valid_to ? "منتهية" : "فعّالة"}</TableCell></TableRow>)}
              {!rates.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">لا توجد تعريفات</TableCell></TableRow>}
            </TableBody></Table>
        </CardContent></Card>
    </div>
  );
}

function ReceiptsList({ receipts, orders, items, orderNo, pName }: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  receipts: any[]; orders: { receipt_id: string; order_id: string; order_value: number; pieces: number; shipping_amount: number }[];
  items: { receipt_id: string; order_id: string; product_id: string; quantity: number; value: number }[];
  orderNo: (id: string | null) => number | undefined; pName: (id: string) => string;
}) {
  return (
    <div className="space-y-3">
      {receipts.map((r) => (
        <Card key={r.id}>
          <CardHeader><CardTitle className="text-base">استلام #{r.receipt_no} · {fmtDate(r.occurred_at)}</CardTitle>
            <p className="text-xs text-muted-foreground">قطع {r.total_pieces} · قيمة {fmtEGP(r.total_value)} · شحن {fmtEGP(r.total_shipping)} · صافي {fmtEGP(r.net_due)} · مدفوع {fmtEGP(r.paid_amount)} · متبقي {fmtEGP(r.remaining_amount)}</p>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table><TableHeader><TableRow><TableHead>الطلب</TableHead><TableHead>القطع</TableHead><TableHead>القيمة</TableHead><TableHead>الشحن</TableHead><TableHead>الأصناف</TableHead></TableRow></TableHeader>
              <TableBody>
                {orders.filter((o) => o.receipt_id === r.id).map((o) => (
                  <TableRow key={o.order_id}><TableCell>#{orderNo(o.order_id) ?? "?"}</TableCell><TableCell>{o.pieces}</TableCell><TableCell>{fmtEGP(o.order_value)}</TableCell><TableCell>{fmtEGP(o.shipping_amount)}</TableCell>
                    <TableCell className="text-xs">{items.filter((i) => i.receipt_id === r.id && i.order_id === o.order_id).map((i) => `${pName(i.product_id)} × ${i.quantity}`).join("، ") || "—"}</TableCell></TableRow>
                ))}
              </TableBody></Table>
          </CardContent>
        </Card>
      ))}
      {!receipts.length && <p className="text-muted-foreground">لا توجد استلامات</p>}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function DeliveriesList({ rows, pName }: { rows: any[]; pName: (orderItemId: string) => string }) {
  return (
    <Card><CardContent className="overflow-x-auto pt-6">
      <Table><TableHeader><TableRow><TableHead>رقم التسليم</TableHead><TableHead>التاريخ</TableHead><TableHead>الطلب</TableHead><TableHead>المستفيد</TableHead><TableHead>الأصناف المسلّمة</TableHead><TableHead>القيمة</TableHead><TableHead>ملاحظات</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((d) => (
            <TableRow key={d.id}><TableCell>#{d.delivery_no}</TableCell><TableCell>{fmtDate(d.occurred_at)}</TableCell><TableCell>#{d.orders?.order_no}{d.orders?.order_reference ? <span className="block text-xs text-muted-foreground">مرجع: {d.orders.order_reference}</span> : null}</TableCell><TableCell>{d.orders?.beneficiaries?.name ?? "—"}</TableCell>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              <TableCell className="text-xs">{(d.order_delivery_items ?? []).map((i: any) => `${pName(i.order_item_id)} × ${i.quantity}`).join("، ") || "—"}</TableCell>
              <TableCell>{fmtEGP(d.value)}</TableCell><TableCell className="text-xs">{d.notes ?? "—"}</TableCell></TableRow>
          ))}
          {!rows.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">لا توجد تسليمات</TableCell></TableRow>}
        </TableBody></Table>
    </CardContent></Card>
  );
}

const REVERSIBLE = ["discount", "penalty", "adjustment", "settlement", "payment_in", "payment_out"];

function ReverseButton({ label, confirm, run }: { label: string; confirm: string; run: (reason: string) => Promise<unknown> }) {
  const refresh = useRefreshAll();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      const reason = window.prompt(confirm)?.trim();
      if (!reason) return;
      setBusy(true);
      try { await run(reason); toast.success("تم العكس وتسجيله"); refresh(); } catch { /* toast shown */ } finally { setBusy(false); }
    }}>{label}</Button>
  );
}

const SETTLE_COLS: [string, string][] = [
  ["net_operations_value", "صافي العمليات"], ["gross_value", "قيمة المنتجات المسلّمة"], ["shipping_total", "الشحن"], ["sender_shipping_total", "شحن على الراسل"], ["returns_full_value", "مرتجع كلي"], ["returns_partial_value", "مرتجع جزئي"],
  ["returns_shipping", "شحن المرتجعات"], ["discounts_total", "خصومات"], ["penalties_total", "غرامات"], ["manual_adjustments_total", "تسويات يدوية"],
  ["payments_in_total", "تحصيلات"], ["payments_out_total", "مدفوع للمندوب"], ["carried_balance", "رصيد مرحّل"], ["total_due", "الإجمالي المستحق"],
  ["settled_amount", "المُسوّى"], ["remaining_balance", "المتبقي"],
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function SettlementsTable({ rows }: { rows: any[] }) {
  const latestActive = rows.filter((c) => !c.reversed_at).sort((a, b) => b.closing_no - a.closing_no)[0];
  return (
    <Card><CardHeader><CardTitle className="text-base">التسويات (نتائج التقفيلات المسجلة)</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <p className="mb-2 text-xs text-muted-foreground">يمكن عكس آخر تقفيل فقط: تعود طلباته "مستحقة للتقفيل" ويُلغى مبلغ التسوية بقيد معاكس، ويبقى السجل الأصلي ظاهرًا.</p>
        <Table><TableHeader><TableRow><TableHead>تقفيل</TableHead><TableHead>التاريخ</TableHead>
          {SETTLE_COLS.map(([, l]) => <TableHead key={l}>{l}</TableHead>)}<TableHead>الحالة</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((c) => (
              <TableRow key={c.id} className={c.reversed_at ? "opacity-60" : ""}><TableCell>#{c.closing_no}</TableCell><TableCell>{fmtDate(c.occurred_at)}</TableCell>
                {SETTLE_COLS.map(([k]) => <TableCell key={k}>{fmtEGP(c[k] ?? 0)}</TableCell>)}
                <TableCell>
                  {c.reversed_at ? <span className="text-xs">معكوس {fmtDate(c.reversed_at)} — {c.reversal_reason}</span>
                    : c.id === latestActive?.id ? <ReverseButton label="عكس التقفيل" confirm={`سبب عكس التقفيل #${c.closing_no}؟`} run={(reason) => dafterRpc("dafter_reverse_closing", { p_closing_id: c.id, p_reason: reason })} />
                    : <span className="text-xs text-muted-foreground">معتمد</span>}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={SETTLE_COLS.length + 3} className="text-center text-muted-foreground">لا توجد تسويات</TableCell></TableRow>}
          </TableBody></Table>
      </CardContent></Card>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function HistoryTable({ rows }: { rows: any[] }) {
  const st = (v: string | null) => (v ? ORDER_STATUS[v] ?? v : "—");
  const se = (v: string | null) => (v ? SETTLE_STATUS[v] ?? v : "—");
  const rs = (v: string | null) => (!v || v === "none" ? "—" : RETURN_STATE[v] ?? v);
  const ids = [...new Set(rows.map((r) => r.changed_by ?? r.user_id).filter(Boolean))] as string[];
  const { data: names } = useQuery({
    queryKey: ["profiles", "names", ids.slice().sort().join(",")],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
      return new Map((data ?? []).map((p) => [p.id, p.full_name || p.email || ""]));
    },
  });
  const time = (iso: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  return (
    <Card><CardHeader><CardTitle className="text-base">سجل تغييرات طلبات المندوب</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <Table><TableHeader><TableRow><TableHead>التاريخ</TableHead><TableHead>الطلب</TableHead><TableHead>الحالة</TableHead><TableHead>التسوية</TableHead><TableHead>حالة المرتجع</TableHead><TableHead>المصدر</TableHead><TableHead>بواسطة</TableHead><TableHead>السبب</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((h) => (
              <TableRow key={h.id}><TableCell className="whitespace-nowrap text-xs">{time(h.created_at)}</TableCell><TableCell>#{h.orders?.order_no}{h.orders?.order_reference ? <span className="block text-xs text-muted-foreground">مرجع: {h.orders.order_reference}</span> : null}</TableCell>
                <TableCell>{st(h.old_status)} ← {st(h.new_status)}</TableCell><TableCell>{se(h.old_settlement)} ← {se(h.new_settlement)}</TableCell>
                <TableCell>{rs(h.old_return_state)} ← {rs(h.new_return_state)}</TableCell><TableCell className="text-xs">{HIST_SOURCE[h.source] ?? h.source}</TableCell>
                <TableCell className="text-xs">{names?.get(h.changed_by ?? h.user_id) || "—"}</TableCell><TableCell className="text-xs">{h.reason ?? "—"}</TableCell></TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">لا يوجد سجل</TableCell></TableRow>}
          </TableBody></Table>
      </CardContent></Card>
  );
}
