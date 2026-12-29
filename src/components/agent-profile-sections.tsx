import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Archive, BarChart3, ChevronDown, IdCard, Lock, Package, Truck, User, Plus, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { OrderReturnReceive } from "@/components/order-return-receive";
import { OrderPendingReturns } from "@/components/return-receipt";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fmtDate, fmtEGP } from "@/lib/dafter";
import { AGENT_KIND, LEDGER_TYPE, ORDER_STATUS, dafterRpc, newKey, selectCls, useRefreshAll, useZones } from "@/lib/delivery";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const PENDING = ["assigned", "received", "partially_delivered"];
const STATUS_NOTE: Record<string, string> = {
  assigned: "تم تجهيز الشحنة وإسنادها للمندوب، في انتظار الاستلام من المخزن.",
  received: "تم استلام الطلب من المخزن وجاري توصيله للعميل.",
  partially_delivered: "تم تسليم جزء من الطلب وجاري توصيل الباقي.",
};
type DisplayStatus = "delivered" | "returned" | "returned_received" | "returned_partial" | "postponed" | "active";
const GROUPS: { key: DisplayStatus; title: string }[] = [
  { key: "active", title: "قيد التنفيذ" },
  { key: "postponed", title: "مؤجل" },
  { key: "delivered", title: "تسليم" },
  { key: "returned", title: "مرتجع" },
  { key: "returned_received", title: "مرتجع تم استلامه" },
  { key: "returned_partial", title: "مرتجع جزئي" },
];
const ARCHIVE_TYPES = ["discount", "penalty", "adjustment", "settlement", "payment_in", "payment_out", "sender_shipping", "receipt_shipping", "return_shipping"];

function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

function Chevron({ open, small }: { open: boolean; small?: boolean }) {
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-full bg-muted text-muted-foreground", small ? "size-6" : "size-7")}>
      <ChevronDown className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} />
    </span>
  );
}

function Badge({ children }: { children: ReactNode }) {
  return <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">{children}</span>;
}

function Section({ icon, title, count, children, defaultOpen = false }: { icon: ReactNode; title: string; count?: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-3xl border border-border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-3.5 text-start">
        <span className="grid size-9 shrink-0 place-items-center rounded-2xl bg-accent text-primary">{icon}</span>
        <h2 className="truncate text-sm font-bold">{title}</h2>
        {count ? <Badge>{count}</Badge> : <span />}
        <Chevron open={open} />
      </button>
      <Collapse open={open}><div className="max-h-[28rem] overflow-auto px-4 pb-4">{children}</div></Collapse>
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-center text-xs text-muted-foreground">{children}</p>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

type StatPeriod = "all" | "today" | "week" | "month" | "custom";
const STAT_PERIODS: [StatPeriod, string][] = [["all", "كل المدة"], ["today", "اليوم"], ["week", "أسبوع"], ["month", "شهر"], ["custom", "مخصص"]];

export function AgentProfileSections({ agent, orders, rates, ledger = [], closings = [] }: { agent: Any; orders: Any[]; rates: Any[]; ledger?: Any[]; closings?: Any[] }) {
  const [period, setPeriod] = useState<StatPeriod>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const inPeriod = (iso: string) => {
    const t = new Date(iso).getTime();
    const now = Date.now();
    if (period === "all") return true;
    if (period === "today") { const d = new Date(); d.setHours(0, 0, 0, 0); return t >= d.getTime(); }
    if (period === "week") return t >= now - 7 * 86400000;
    if (period === "month") return t >= now - 30 * 86400000;
    if (from && t < new Date(from).getTime()) return false;
    if (to && t >= new Date(to).getTime() + 86400000) return false;
    return true;
  };
  const scoped = orders.filter((o) => o.status !== "cancelled" && inPeriod(o.occurred_at));
  const delivered = scoped.filter((o) => o.status === "delivered").length;
  const pending = scoped.filter((o) => PENDING.includes(o.status));
  const agentShip = (o: Any) => {
    const r = rates.find((x) => !x.valid_to && x.zone_id === o.zone_id) ?? rates.find((x) => x.zone_id === o.zone_id);
    return Number(r?.amount ?? 0);
  };
  void agentShip;
  // العهدة الفعلية = القطع الموجودة فعلًا مع المندوب من حركات المخزن (تشمل المرتجع المعلّق حتى يُستلم) — مستقلة عن التقفيل المالي
  const { data: custodyRows } = useQuery({
    queryKey: ["agent_custody_by_order", agent.id],
    queryFn: async () => {
      const { data, error } = await db.from("agent_custody_by_order").select("order_id, qty, value").eq("agent_id", agent.id);
      if (error) throw error;
      return (data ?? []) as { order_id: string; qty: number; value: number }[];
    },
  });
  const scopedIds = new Set(scoped.map((o) => o.id));
  const pendingMoney = (custodyRows ?? []).filter((r) => scopedIds.has(r.order_id)).reduce((s, r) => s + Number(r.value), 0);
  // الطلبات التي لم تُقفَّل ماليًا بعد
  const unsettled = orders.filter((o) => o.status !== "cancelled" && o.settlement_status !== "closed");
  const balance = Number(agent.balance ?? 0);
  const active = rates.filter((r) => !r.valid_to);
  const zoneNames = [...new Set(active.map((r) => r.delivery_zones?.name).filter(Boolean))] as string[];
  const zonesLabel = zoneNames.slice(0, 2).join(" و");

  return (
    <div className="space-y-4">
      <ProfileHeader agent={agent} zonesLabel={zonesLabel}>
        <dl className="divide-y divide-border">
          <InfoRow label="الاسم الكامل" value={agent.name} />
          <InfoRow label="رقم الهاتف" value={agent.phone || "غير مسجل"} />
          <InfoRow label="كود المندوب" value={`#${String(agent.id).slice(0, 6).toUpperCase()}`} />
          <InfoRow label="وسيلة التوصيل" value={AGENT_KIND[agent.kind] ?? "غير مسجل"} />
          <InfoRow label="المناطق المسؤول عنها" value={zoneNames.join("، ") || "لا توجد"} />
          <InfoRow label="تاريخ الانضمام" value={agent.created_at ? fmtDate(agent.created_at) : "—"} />
        </dl>
      </ProfileHeader>

      <section className="rounded-3xl border border-border bg-card px-4 py-3">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-bold"><BarChart3 className="size-4 text-primary" /> الأداء</h2>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {STAT_PERIODS.map(([k, l]) => (
            <button key={k} type="button" onClick={() => setPeriod(k)} className={cn("rounded-full px-3 py-1.5 text-xs font-bold", period === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{l}</button>
          ))}
        </div>
        {period === "custom" && (
          <div className="mb-2 grid grid-cols-2 gap-2">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="من" />
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="إلى" />
          </div>
        )}
        <div className="grid grid-cols-2 [&>*:nth-child(odd)]:border-e [&>*:nth-child(-n+2)]:border-b [&>*]:border-border">
          <StatBox value={String(scoped.length)} label="إجمالي الطلبات" />
          <StatBox value={`${scoped.length ? Math.round((delivered / scoped.length) * 100) : 0}%`} label="نسبة التسليم" />
          <StatBox value={String(pending.length)} label="تحت التسليم" />
          <StatBox value={fmtEGP(pendingMoney)} label="قيمة العهدة الفعلية" />
        </div>
        <div className={cn("mt-3 flex items-center gap-3 rounded-2xl p-3", balance > 0.005 ? "bg-destructive/10" : balance < -0.005 ? "bg-accent" : "bg-muted")}>
          <Wallet className={cn("size-6 shrink-0", balance > 0.005 ? "text-destructive" : "text-primary")} />
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">المحفظة (الرصيد اللحظي)</p>
            <p className="text-sm font-extrabold">
              {Math.abs(balance) < 0.005 ? "متزن — لا مبالغ مستحقة" : balance > 0 ? `مطلوب منه دفع ${fmtEGP(balance)}` : `رصيد زيادة له ${fmtEGP(-balance)}`}
            </p>
          </div>
        </div>
      </section>

      <Section icon={<Package className="size-4" />} title="الطلبات" count={`${unsettled.length} طلب`}>
        <div className="space-y-3">
          {GROUPS.map((g) => {
            const list = orders.filter((o) => orderDisplayStatus(o) === g.key);
            return <StatusGroup key={g.key} title={g.title} list={list} />;
          })}
        </div>
      </Section>

      {(() => {
        const pendingRet = orders.filter((o) => orderDisplayStatus(o) === "returned");
        return pendingRet.length ? (
          <Section icon={<Package className="size-4" />} title="مرتجعات في عهدة المندوب" count={`${pendingRet.length} طلب`}>
            <div className="divide-y divide-border">{pendingRet.map((o) => <OrderItem key={o.id} o={o} />)}</div>
          </Section>
        ) : null;
      })()}

      <Section icon={<Lock className="size-4" />} title="التقفيل" count={`${orders.filter((o) => o.settlement_status === "due").length} طلب`}>
        <ClosingBox agentId={agent.id} orders={orders} ledger={ledger} />
      </Section>

      <Section icon={<Truck className="size-4" />} title="مناطق وأسعار الشحن" count={`${active.length} مناطق`}>
        <ZoneRates agentId={agent.id} active={active} />
      </Section>

      <Section icon={<Plus className="size-4" />} title="تسوية مالية">
        <AddBalance agentId={agent.id} />
      </Section>

      <Section icon={<Archive className="size-4" />} title="أرشيف التقفيلات" count={`${closings.length}`}>
        <ClosingsArchive closings={closings} />
      </Section>

      <Section icon={<Archive className="size-4" />} title="أرشيف العمليات المالية">
        <FinanceArchive ledger={ledger.filter((l) => !l.order_id || orders.find((o) => o.id === l.order_id)?.settlement_status !== "not_due")} closings={closings} />
      </Section>
    </div>
  );
}

function ProfileHeader({ agent, zonesLabel, children }: { agent: Any; zonesLabel: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-3xl border border-border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-3.5 text-start">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-info-soft text-info"><User className="size-5" /></span>
        <div className="min-w-0">
          <h1 className="truncate text-base font-extrabold">{agent.name}</h1>
          <p className="truncate text-xs text-muted-foreground">{AGENT_KIND[agent.kind] ?? "مندوب"}{zonesLabel ? ` — ${zonesLabel}` : agent.phone ? ` — ${agent.phone}` : ""}</p>
        </div>
        <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold", agent.is_active ? "bg-accent text-primary" : "bg-muted text-muted-foreground")}>{agent.is_active ? "نشط" : "موقوف"}</span>
        <Chevron open={open} />
      </button>
      <Collapse open={open}><div className="flex items-center gap-2 px-4 pt-1 text-xs font-bold text-muted-foreground"><IdCard className="size-4" /> البيانات الأساسية</div><div className="px-4 pb-3">{children}</div></Collapse>
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 py-2.5 text-sm">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-end font-semibold">{value}</dd>
    </div>
  );
}

function StatBox({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex h-14 flex-col justify-center px-3 text-center">
      <p className="truncate text-base font-extrabold leading-tight text-primary">{value}</p>
      <p className="truncate text-[11px] leading-tight text-muted-foreground">{label}</p>
    </div>
  );
}

function StatusGroup({ title, list }: { title: string; list: Any[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border border-border">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-3.5 py-3 text-start">
        <span className="truncate text-sm font-bold">{title}</span>
        <Badge>{list.length}</Badge>
        <Chevron open={open} small />
      </button>
      <Collapse open={open}>
        <div className="max-h-96 overflow-auto divide-y divide-border px-3.5 pb-1">
          {list.map((o) => <OrderItem key={o.id} o={o} />)}
          {!list.length && <Empty>لا توجد طلبات في هذه الحالة</Empty>}
        </div>
      </Collapse>
    </div>
  );
}

const DISPLAY_STATUS: Record<DisplayStatus, { label: string; className: string; dot: string }> = {
  delivered: { label: "تسليم", className: "bg-accent text-primary", dot: "bg-primary" },
  returned: { label: "مرتجع", className: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
  returned_received: { label: "مرتجع تم استلامه", className: "bg-muted text-foreground", dot: "bg-muted-foreground" },
  returned_partial: { label: "مرتجع جزئي", className: "bg-chart-5/15 text-destructive", dot: "bg-chart-5" },
  postponed: { label: "مؤجل", className: "bg-chart-4/20 text-secondary", dot: "bg-chart-4" },
  active: { label: "قيد التنفيذ", className: "bg-info-soft text-info", dot: "bg-info" },
};

const STATUS_OPTIONS: DisplayStatus[] = ["delivered", "returned", "returned_received", "returned_partial", "postponed", "active"];

function orderDisplayStatus(order: Any): DisplayStatus {
  // مرتجع لم يُستلم بعد يُعرض قبل حالة الكميات حتى لا يوحي بأنه رجع
  if (order.return_state === "pending_full") return "returned";
  if (order.return_state === "pending_partial") return "returned_partial";
  // المرتجع (كلي أو جزئي) تم استلامه ولا يوجد شيء معلّق
  if (["returned_full", "returned_partial", "cancelled"].includes(order.status)) return "returned_received";
  if (order.status === "partially_delivered") return "returned_partial";
  if (order.status === "delivered") return "delivered";
  if (order.is_postponed || order.status === "postponed") return "postponed";
  return "active";
}

function StatusPill({ status }: { status: DisplayStatus }) {
  const config = DISPLAY_STATUS[status];
  return <span className={cn("inline-flex shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold", config.className)}>{config.label}</span>;
}

function OrderItem({ o }: { o: Any }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [partialOpen, setPartialOpen] = useState(false);
  const refresh = useRefreshAll();
  const keyRef = useRef(newKey());
  const currentStatus = orderDisplayStatus(o);

  async function change(status: DisplayStatus) {
    if (status === currentStatus) return;
    if (status === "returned_partial") {
      setPartialOpen(true);
      return;
    }
    setBusy(true);
    try {
      if (status === "delivered") {
        await dafterRpc("dafter_record_delivery", { p_order_id: o.id, p_items: [], p_idempotency_key: keyRef.current, p_notes: null });
      } else if (status === "returned") {
        await dafterRpc("dafter_set_return_state", { p_order_id: o.id, p_state: "pending_full", p_reason: null });
      } else if (status === "returned_received") {
        // مرتجع معلّق موجود = تعريف ما ينتظر الاستلام: نستلمه هو نفسه، ولا ننشئ مرتجعًا جديدًا
        const { data: pend, error: pErr } = await db.from("order_returns").select("id")
          .eq("order_id", o.id).eq("receipt_status", "pending_receipt").is("voided_at", null);
        if (pErr) { toast.error(pErr.message); throw pErr; }
        if ((pend ?? []).length) {
          for (const r of pend as Any[]) await dafterRpc("dafter_receive_return", { p_return_id: r.id, p_idempotency_key: `${keyRef.current}-${r.id}` });
        } else {
          // لا يوجد مرتجع معلّق: نرجع فقط ما هو فعلًا في عهدة المندوب (القطع المسلَّمة للعميل لا تُمس)
          const { data: prog, error } = await db.from("order_item_progress")
            .select("order_item_id, received_qty, delivered_qty, returned_custody_qty").eq("order_id", o.id);
          if (error) { toast.error(error.message); throw error; }
          const custody = ((prog ?? []) as Any[]).map((r) => ({ order_item_id: r.order_item_id, quantity: Number(r.received_qty) - Number(r.delivered_qty) - Number(r.returned_custody_qty) })).filter((r) => r.quantity > 0);
          if (!custody.length) { toast.error("لا توجد قطع في عهدة المندوب لهذا الطلب — مرتجع بعد التسليم يُسجَّل من صفحة المرتجعات"); throw new Error("nothing"); }
          await dafterRpc("dafter_create_return", { p_order_id: o.id, p_source: "custody", p_receipt_status: "received", p_items: custody, p_idempotency_key: keyRef.current, p_return_shipping: 0, p_agent_shipping_share: 0, p_notes: null });
        }
      } else if (status === "postponed") {
        await dafterRpc("dafter_order_action", { p_order_id: o.id, p_action: "postpone", p_agent_id: null, p_postponed_until: null });
      } else {
        if (o.return_state && o.return_state !== "none") {
          await dafterRpc("dafter_set_return_state", { p_order_id: o.id, p_state: "none", p_reason: null });
        }
        if (o.is_postponed || o.status === "postponed") {
          await dafterRpc("dafter_order_action", { p_order_id: o.id, p_action: "unpostpone", p_agent_id: null, p_postponed_until: null });
        }
      }
      toast.success("تم تحديث حالة الطلب");
      keyRef.current = newKey();
      refresh();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setOpen((v) => !v); } }}
        className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-0.5 py-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <p className="truncate text-sm font-bold">{o.beneficiaries?.name ?? "عميل"}{o.order_reference ? <span className="ms-2 text-xs font-medium text-muted-foreground">مرجع: {o.order_reference}</span> : null}</p>
        <span className="whitespace-nowrap text-sm font-extrabold text-primary">{fmtEGP(o.total_amount)}</span>
        <div onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
          <Select value={currentStatus} onValueChange={(v) => change(v as DisplayStatus)} disabled={busy}>
            <SelectTrigger className="h-8 w-auto gap-1 px-2 text-xs" aria-label="تعديل الحالة">
              <span>تعديل</span>
            </SelectTrigger>
            <SelectContent position="popper" align="end" className="min-w-48">
              {STATUS_OPTIONS.map((status) => (
                <SelectItem key={status} value={status} className="min-h-11 py-2.5 data-[state=checked]:bg-accent data-[state=checked]:font-bold">
                  <span className="flex items-center gap-2">
                    <span className={cn("size-3 rounded-full", DISPLAY_STATUS[status].dot)} />
                    {DISPLAY_STATUS[status].label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="col-span-3 flex min-w-0 items-center gap-2 truncate text-[11px] text-muted-foreground">
          <span dir="ltr">{o.beneficiaries?.phone || "غير مسجل"}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate" dir="ltr">{o.id}</span>
        </p>
      </div>
      <Collapse open={open}>
        <div className="mb-3 space-y-1.5 rounded-2xl bg-muted p-3 text-xs">
          <p className="text-muted-foreground">{STATUS_NOTE[o.status] ?? ORDER_STATUS[o.status]}</p>
          <Line k="اسم العميل" v={o.beneficiaries?.name ?? "—"} />
          <Line k="رقم الهاتف" v={o.beneficiaries?.phone ? <a href={`tel:${o.beneficiaries.phone}`} dir="ltr" className="text-primary">{o.beneficiaries.phone}</a> : "غير مسجل"} />
          <Line k="رقم الطلب" v={`#${o.order_no}`} />
          {o.order_reference ? <Line k="مرجع الطلب" v={o.order_reference} /> : null}
          <Line k="معرّف الطلب" v={<span dir="ltr" className="font-mono text-[10px]">{o.id}</span>} />
          {o.delivery_zones?.name && <Line k="المنطقة" v={o.delivery_zones.name} />}
          {o.address && <Line k="العنوان" v={o.address} />}
          {o.products && <Line k="المنتجات" v={o.products} />}
          <Line k="قيمة المنتجات" v={fmtEGP(o.total_amount)} />
          <Line k="شحن المنطقة" v={fmtEGP(Number(o.shipping ?? 0))} />
          {Number(o.net ?? 0) !== 0 && <Line k="صافي التسليم (بعد الشحن)" v={fmtEGP(Number(o.net))} />}
          <Line k="التاريخ" v={fmtDate(o.occurred_at)} />
          {o.notes && <Line k="ملاحظات" v={o.notes} />}
          <Line k="الحالة الحالية" v={<StatusPill status={currentStatus} />} />
          <OrderPendingReturns orderId={o.id} />
        </div>
      </Collapse>
      <OrderReturnReceive order={partialOpen ? o : null} mode="partial" onClose={() => setPartialOpen(false)} />
    </div>
  );
}

function Line({ k, v }: { k: string; v: ReactNode }) {
  return <p className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="text-end font-semibold">{v}</span></p>;
}

function ClosingBox({ agentId, orders, ledger }: { agentId: string; orders: Any[]; ledger: Any[] }) {
  const refresh = useRefreshAll();
  const eligible = orders.filter((o) => o.settlement_status === "due");
  const ids = eligible.map((o) => o.id).sort();
  const [settled, setSettled] = useState("");
  const [notes, setNotes] = useState("");
  const [senderShip, setSenderShip] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newKey());
  const { data: pv } = useQuery({
    queryKey: ["closing_preview", agentId, ids.join(",")],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await db.rpc("dafter_closing_preview", { p_agent_id: agentId, p_order_ids: ids });
      if (error) throw error;
      return data as { total_due: number };
    },
  });
  // شحن على الراسل مصدره الوحيد قيد «شحن على الراسل» في دفتر المندوب — طلب واحد = قيد واحد على الأكثر
  const hasSender = (id: string) => ledger.some((l) => l.order_id === id && (l.entry_type === "sender_shipping" || (l.entry_type === "return_shipping" && Number(l.amount) < 0)) && !l.superseded_at);
  const extras = eligible.map((o) => ({ id: o.id, amt: Number(senderShip[o.id] || 0) })).filter((x) => x.amt > 0 && !hasSender(x.id));
  const extraTotal = extras.reduce((a, x) => a + x.amt, 0);
  const due = Number(pv?.total_due ?? 0) - extraTotal;

  async function submit() {
    const s = settled === "" ? Math.max(due, 0) : Number(settled);
    if (!Number.isFinite(s) || s < 0) { toast.error("المبلغ المدفوع غير صحيح"); return; }
    if (eligible.some((o) => Number(senderShip[o.id] || 0) < 0)) { toast.error("شحن على الراسل لا يكون سالبًا"); return; }
    if (!confirm(`تأكيد تقفيل ${ids.length} طلب؟ صافي المستحق ${fmtEGP(Math.abs(due))} — المدفوع ${fmtEGP(s)}`)) return;
    setBusy(true);
    try {
      for (const x of extras) {
        await dafterRpc("dafter_set_sender_shipping", { p_order_id: x.id, p_amount: x.amt, p_idempotency_key: `${keyRef.current}-ss-${x.id}`, p_notes: null });
      }
      await dafterRpc("dafter_create_closing", { p_agent_id: agentId, p_order_ids: ids, p_settled_amount: s, p_idempotency_key: keyRef.current, p_notes: notes.trim().slice(0, 500) || null });
      toast.success("تم تقفيل الحساب");
      keyRef.current = newKey(); setSettled(""); setNotes(""); setSenderShip({});
      refresh();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  if (!eligible.length) return <Empty>لا توجد طلبات مستحقة للتقفيل</Empty>;
  return (
    <div className="space-y-4">
      <div className="divide-y divide-border">
        {eligible.map((o) => {
          const led = ledger.filter((l) => l.order_id === o.id && !l.superseded_at);
          const sum = (f: (l: Any) => boolean, k: string = "amount") => led.filter(f).reduce((x, l) => x + Number(l[k] ?? 0), 0);
          const gross = sum((l) => l.entry_type === "delivery_net", "gross_amount");
          const ship = sum((l) => l.entry_type === "delivery_net", "shipping_amount");
          const netOps = sum((l) => l.entry_type === "delivery_net");
          const retEff = sum((l) => l.entry_type === "return_value");
          const sender = sum((l) => l.entry_type === "sender_shipping" || (l.entry_type === "return_shipping" && Number(l.amount) < 0));
          const legacy = sum((l) => ["receipt_value", "receipt_shipping"].includes(l.entry_type));
          const already = hasSender(o.id);
          const net = led.reduce((x, l) => x + Number(l.amount), 0) - (already ? 0 : Number(senderShip[o.id] || 0));
          const ds = orderDisplayStatus(o);
          return (
            <div key={o.id} className="space-y-1 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold">#{o.order_no} · {o.beneficiaries?.name ?? "عميل"}{o.order_reference ? <span className="ms-2 text-xs font-medium text-muted-foreground">مرجع: {o.order_reference}</span> : null}</p>
                <StatusPill status={ds} />
              </div>
              <Line k="قيمة منتجات الطلب" v={fmtEGP(o.total_amount)} />
              {gross !== 0 && <Line k="قيمة المُسلَّم فعليًا" v={fmtEGP(gross)} />}
              {ship !== 0 && <Line k="شحن التوصيل" v={`− ${fmtEGP(ship)}`} />}
              {netOps !== 0 && <Line k="صافي عملية التوصيل" v={fmtEGP(netOps)} />}
              {legacy !== 0 && <Line k="قيود سابقة (نموذج قديم)" v={fmtEGP(legacy)} />}
              {retEff !== 0 && <Line k="مرتجع بعد التسليم / فرق مرتجع" v={`− ${fmtEGP(Math.abs(retEff))}`} />}
              {sender !== 0 && <Line k="شحن على الراسل (مسجَّل — لصالحه)" v={fmtEGP(Math.abs(sender))} />}
              {!already && (
                <label className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-muted-foreground">شحن على الراسل (يدوي حسب الاتفاق — اختياري)</span>
                  <Input type="number" min={0} inputMode="decimal" className="h-9 w-28" placeholder="0" value={senderShip[o.id] ?? ""} onChange={(e) => setSenderShip((m) => ({ ...m, [o.id]: e.target.value }))} />
                </label>
              )}
              <div className="flex justify-between border-t border-border pt-1 font-bold">
                <span>صافي المستحق</span>
                <span className="text-primary">{fmtEGP(Math.abs(net))} {net > 0.005 ? "عليه" : net < -0.005 ? "له" : ""}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between rounded-2xl bg-muted p-3.5">
        <span className="text-xs text-muted-foreground">إجمالي المستحق تقفيله</span>
        <span className="text-base font-extrabold text-primary">{fmtEGP(Math.abs(due))} {due > 0 ? "عليه" : due < 0 ? "له" : ""}</span>
      </div>
      <Input type="number" min={0} placeholder={`المبلغ المدفوع الآن (افتراضي ${fmtEGP(Math.max(due, 0))})`} value={settled} onChange={(e) => setSettled(e.target.value)} />
      <Textarea placeholder="ملحوظات (اختياري)" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
      <Button className="h-11 w-full" disabled={busy} onClick={submit}><Lock /> تقفيل الحساب</Button>
    </div>
  );
}

function ClosingsArchive({ closings }: { closings: Any[] }) {
  if (!closings.length) return <Empty>لا توجد تقفيلات سابقة</Empty>;
  const bal = (n: number) => `${fmtEGP(Math.abs(n))} ${Math.abs(n) < 0.005 ? "" : n > 0 ? "عليه" : "له"}`;
  return (
    <div className="divide-y divide-border">
      {closings.map((c) => (
        <div key={c.id} className="space-y-1 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold">تقفيل #{c.closing_no}{c.reversed_at ? " (معكوس)" : ""}</p>
            <span className="text-[11px] text-muted-foreground">{fmtDate(c.occurred_at)}</span>
          </div>
          <Line k="إجمالي المستحق" v={bal(Number(c.total_due ?? 0))} />
          <Line k="المدفوع" v={fmtEGP(Number(c.settled_amount ?? 0))} />
          <Line k="المتبقي" v={bal(Number(c.remaining_balance ?? 0))} />
          {c.notes && <p className="text-muted-foreground">ملحوظة: {c.notes}</p>}
        </div>
      ))}
    </div>
  );
}

function FinanceArchive({ ledger, closings }: { ledger: Any[]; closings: Any[] }) {
  // الرصيد قبل/بعد محسوب من كامل قيود دفتر المندوب بالترتيب الزمني (موجب = عليه، سالب = له)
  const sorted = [...ledger].sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  const run = new Map<string, { before: number; after: number }>();
  let acc = 0;
  for (const l of sorted) { const before = acc; acc += Number(l.amount || 0); run.set(l.id, { before, after: acc }); }
  const balAt = (iso: string) => sorted.filter((l) => String(l.occurred_at) <= String(iso)).reduce((x, l) => x + Number(l.amount || 0), 0);
  const rows = [
    ...ledger.filter((l) => ARCHIVE_TYPES.includes(l.entry_type)).map((l) => ({ id: l.id, type: LEDGER_TYPE[l.entry_type] ?? l.entry_type, date: l.occurred_at, amount: Number(l.amount), notes: (l.agent_payments?.notes ?? l.description) as string | null, before: run.get(l.id)?.before, after: run.get(l.id)?.after })),
    ...closings.map((c) => ({ id: c.id, type: `تقفيل #${c.closing_no}${c.reversed_at ? " (معكوس)" : ""}`, date: c.occurred_at, amount: Number(c.settled_amount), notes: c.notes as string | null, before: undefined as number | undefined, after: balAt(c.occurred_at) as number | undefined })),
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const bal = (n: number) => `${fmtEGP(Math.abs(n))} ${Math.abs(n) < 0.005 ? "" : n > 0 ? "عليه" : "له"}`;
  if (!rows.length) return <Empty>لا توجد عمليات مالية سابقة</Empty>;
  return (
    <div className="divide-y divide-border">
      {rows.map((r) => (
        <div key={r.id} className="py-2.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{r.type}</p>
              <p className="text-[11px] text-muted-foreground">{fmtDate(r.date)}</p>
            </div>
            <span className="text-sm font-extrabold text-primary">{fmtEGP(Math.abs(r.amount))}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
            {r.before !== undefined && <span>الرصيد قبل: <b className="text-foreground">{bal(r.before)}</b></span>}
            {r.after !== undefined && <span>الرصيد بعد: <b className="text-foreground">{bal(r.after)}</b></span>}
          </div>
          {r.notes && <p className="mt-1 text-[11px] text-muted-foreground">ملحوظة: {r.notes}</p>}
        </div>
      ))}
    </div>
  );
}

function ZoneRates({ agentId, active }: { agentId: string; active: Any[] }) {
  const refresh = useRefreshAll();
  const { data: zones } = useZones();
  const [edit, setEdit] = useState<string | null>(null);
  const [val, setVal] = useState("");
  const [adding, setAdding] = useState(false);
  const [newZone, setNewZone] = useState("");
  const [busy, setBusy] = useState(false);
  const used = new Set(active.map((r) => r.zone_id));

  async function save(zoneId: string, amount: string) {
    const amt = Number(amount);
    if (!zoneId) { toast.error("اختار المنطقة"); return; }
    if (amount === "" || !Number.isFinite(amt) || amt < 0) { toast.error("قيمة الشحن غير صحيحة"); return; }
    setBusy(true);
    try {
      await dafterRpc("dafter_set_shipping_rate", { p_agent_id: agentId, p_zone_id: zoneId, p_amount: amt });
      toast.success("تم حفظ سعر الشحن");
      setEdit(null); setAdding(false); setVal(""); setNewZone("");
      refresh();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="divide-y divide-border">
        {active.map((r) => (
          <div key={r.id} className="py-2.5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3">
              <span className="truncate text-sm font-bold">{r.delivery_zones?.name ?? "—"}</span>
              <span className="text-sm font-extrabold text-primary">{fmtEGP(r.amount)}</span>
              <Button size="sm" variant="secondary" onClick={() => { setEdit(edit === r.id ? null : r.id); setVal(String(r.amount)); }}>تعديل</Button>
            </div>
            <Collapse open={edit === r.id}>
              <div className="flex gap-2 pt-3">
                <Input type="number" min={0} value={val} onChange={(e) => setVal(e.target.value)} className="rounded-full" />
                <Button size="sm" className="h-10" disabled={busy} onClick={() => save(r.zone_id, val)}>حفظ</Button>
              </div>
            </Collapse>
          </div>
        ))}
        {!active.length && <Empty>لا توجد مناطق بعد</Empty>}
      </div>
      <Collapse open={adding}>
        <div className="grid gap-2 pt-3 sm:grid-cols-[1fr_1fr_auto]">
          <select className={selectCls} value={newZone} onChange={(e) => setNewZone(e.target.value)}>
            <option value="">اختار المنطقة</option>
            {(zones ?? []).filter((z) => !used.has(z.id)).map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
          <Input type="number" min={0} placeholder="سعر الشحن" value={adding ? val : ""} onChange={(e) => setVal(e.target.value)} />
          <Button disabled={busy} onClick={() => save(newZone, val)}>حفظ</Button>
        </div>
      </Collapse>
      <Button className="mt-4 h-11 w-full" onClick={() => { setAdding((v) => !v); setEdit(null); setVal(""); }}>
        <Plus /> إضافة منطقة جديدة
      </Button>
    </div>
  );
}

function AddBalance({ agentId }: { agentId: string }) {
  const [direction, setDirection] = useState<"from_agent" | "to_agent">("from_agent");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newKey());
  const refresh = useRefreshAll();
  async function submit() {
    const n = Number(amount);
    if (!(n > 0)) { toast.error("أدخل مبلغًا صحيحًا أكبر من صفر"); return; }
    setBusy(true);
    try {
      await dafterRpc("dafter_agent_payment", { p_agent_id: agentId, p_direction: direction, p_amount: n, p_idempotency_key: keyRef.current, p_order_id: null, p_notes: notes.trim().slice(0, 500) || null });
      toast.success(direction === "from_agent" ? "تمت إضافة الرصيد" : "تمت تسوية الرصيد");
      keyRef.current = newKey();
      setAmount(""); setNotes("");
      refresh();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2.5 text-sm">
      <div className="grid grid-cols-2 gap-2">
        {([["from_agent", "إضافة رصيد", "أموال دفعها المندوب لنا"], ["to_agent", "تسوية رصيد", "أموال أخذها المندوب منا"]] as const).map(([k, l, d]) => (
          <button key={k} type="button" onClick={() => setDirection(k)} className={cn("rounded-2xl border p-3 text-start", direction === k ? "border-primary bg-accent" : "border-border")}>
            <p className="text-sm font-bold">{l}</p>
            <p className="text-[11px] text-muted-foreground">{d}</p>
          </button>
        ))}
      </div>
      <Input type="number" inputMode="decimal" min="0" placeholder="المبلغ" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-11" />
      <Input placeholder="ملحوظة (اختياري)" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} className="h-11" />
      <Button type="button" className="h-11 w-full" disabled={busy} onClick={submit}>{busy ? "جارٍ الحفظ..." : direction === "from_agent" ? "إضافة الرصيد" : "تسوية الرصيد"}</Button>
      <p className="text-[11px] text-muted-foreground">عملية مستقلة عن التقفيل، وتظهر فورًا في المحفظة وأرشيف العمليات المالية.</p>
    </div>
  );
}
