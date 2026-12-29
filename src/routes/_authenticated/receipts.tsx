import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { ChevronDown, PackageCheck } from "lucide-react";
import type { Order } from "@/lib/delivery";
import { AccordionCard, AccordionList, CardField, DetailGrid, EmptyState, ListToolbar, StatusPill } from "@/components/data-cards";
import { toast } from "sonner";
import { fmtEGP, fmtDate } from "@/lib/dafter";
import { ORDER_STATUS, currentRate, dafterRpc, newKey, selectCls, useAgents, useOrders, useRates, useRefreshAll } from "@/lib/delivery";

export const Route = createFileRoute("/_authenticated/receipts")({
  head: () => ({
    meta: [
      { title: "الاستلام | dafter" },
      { name: "description", content: "تسليم الطلبات للمندوب: حساب الشحن حسب التعريفة السارية، الصافي، المدفوع والمتبقي." },
      { property: "og:title", content: "الاستلام | dafter" },
      { property: "og:description", content: "تسليم الطلبات للمندوب وحساب الشحن والصافي." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReceiptsPage,
});

type ReceiptRow = { id: string; receipt_no: number; occurred_at: string; agents?: { name: string }; total_pieces: number; total_value: number; total_shipping: number; net_due: number; paid_amount: number; remaining_amount: number };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function ReceiptsPage() {
  const { data: agents } = useAgents();
  const { data: orders } = useOrders();
  const { data: rates } = useRates();
  const refresh = useRefreshAll();
  const [agent, setAgent] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<"full" | "partial" | "credit">("credit");
  const [paid, setPaid] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newKey());

  const { data: receipts } = useQuery({
    queryKey: ["agent_receipts"],
    queryFn: async () => {
      const { data, error } = await db.from("agent_receipts").select("*, agents(name)").order("occurred_at", { ascending: false }).limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });

  const [rq, setRq] = useState("");
  const shownReceipts = ((receipts ?? []) as ReceiptRow[]).filter((r) => !rq.trim() || `${r.receipt_no} ${r.agents?.name ?? ""}`.includes(rq.trim()));
  const eligible = (orders ?? []).filter((o) => ["new", "postponed", "assigned"].includes(o.status) && (!o.agent_id || o.agent_id === agent));
  // طلبات منطقة المندوب (التي لها تعريفة سارية) أولًا
  const sortedEligible = [...eligible].sort((a, b) => Number(!currentRate(rates, agent, a.zone_id)) - Number(!currentRate(rates, agent, b.zone_id)));
  const eligibleIds = eligible.map((o) => o.id).sort().join(",");
  const { data: itemsByOrder = new Map<string, string[]>() } = useQuery({
    queryKey: ["receipt_order_items", eligibleIds],
    enabled: !!agent && eligible.length > 0,
    queryFn: async () => {
      const { data, error } = await db.from("order_items").select("order_id, quantity, products(name)").in("order_id", eligible.map((o) => o.id));
      if (error) throw error;
      const m = new Map<string, string[]>();
      for (const r of (data ?? []) as { order_id: string; quantity: number; products?: { name: string } | null }[]) {
        const arr = m.get(r.order_id) ?? [];
        arr.push(`${r.products?.name ?? "—"} × ${Number(r.quantity)}`);
        m.set(r.order_id, arr);
      }
      return m;
    },
  });
  const chosen = eligible.filter((o) => sel.has(o.id));
  const lines = chosen.map((o) => ({ o, rate: currentRate(rates, agent, o.zone_id) }));
  const value = chosen.reduce((s, o) => s + Number(o.total_amount), 0);
  const ship = lines.reduce((s, l) => s + Number(l.rate?.amount ?? 0), 0);
  const net = value - ship;
  const paidNum = mode === "full" ? net : mode === "credit" ? 0 : Number(paid || 0);
  const missing = lines.filter((l) => !l.rate);

  async function submit() {
    if (!agent) { toast.error("اختار المندوب/الشركة"); return; }
    if (!chosen.length) { toast.error("اختار طلبًا واحدًا على الأقل"); return; }
    if (missing.length) { toast.error("يوجد طلبات بدون تعريفة شحن سارية لهذا المندوب"); return; }
    if (mode === "partial" && (!(paidNum > 0) || paidNum >= net)) { toast.error("المدفوع الجزئي لازم يكون أكبر من صفر وأقل من الصافي"); return; }
    setBusy(true);
    try {
      await dafterRpc("dafter_create_receipt", { p_agent_id: agent, p_order_ids: chosen.map((o) => o.id), p_paid_amount: Math.max(0, paidNum), p_idempotency_key: keyRef.current, p_notes: notes || null });
      toast.success("تم اعتماد الاستلام — البضاعة الآن بعهدة المندوب");
      keyRef.current = newKey(); setSel(new Set()); setPaid(""); setNotes("");
      refresh();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">الاستلام (تسليم الطلبات للمندوب)</h1>
      <Card>
        <CardHeader><CardTitle>استلام جديد</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <select className={selectCls} value={agent} onChange={(e) => { setAgent(e.target.value); setSel(new Set()); }}>
            <option value="">اختار المندوب/الشركة</option>
            {(agents ?? []).filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          {agent && (
            <>
              <div className="space-y-2">
                {sortedEligible.map((o) => (
                  <ReceiptOrderCard
                    key={o.id}
                    order={o}
                    products={itemsByOrder.get(o.id) ?? []}
                    rate={currentRate(rates, agent, o.zone_id)?.amount}
                    checked={sel.has(o.id)}
                    onCheck={(c) => { const s = new Set(sel); if (c) s.add(o.id); else s.delete(o.id); setSel(s); }}
                  />
                ))}
                {!eligible.length && <p className="py-4 text-center text-sm text-muted-foreground">لا توجد طلبات متاحة للاستلام</p>}
              </div>
              <div className="grid gap-2 rounded-md border p-4 text-sm sm:grid-cols-4">
                <div>عدد الطلبات: <b>{chosen.length}</b></div>
                <div>قيمة المنتجات: <b>{fmtEGP(value)}</b></div>
                <div>إجمالي الشحن: <b>{fmtEGP(ship)}</b></div>
                <div>الصافي المتوقع عند التسليم: <b>{fmtEGP(net)}</b></div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div><Label>التسوية</Label>
                  <select className={selectCls} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                    <option value="credit">بدون دفع مقدم (الافتراضي)</option><option value="partial">دفع مقدم جزئي</option><option value="full">دفع مقدم كامل</option>
                  </select></div>
                {mode === "partial" && <div><Label>المدفوع</Label><Input type="number" min={0} value={paid} onChange={(e) => setPaid(e.target.value)} /></div>}
                <div><Label>ملاحظات</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
              </div>
              <p className="text-sm">المدفوع: <b>{fmtEGP(paidNum)}</b> · المتبقي: <b>{fmtEGP(net - paidNum)}</b></p>
              <Button disabled={busy} onClick={submit}>اعتماد الاستلام</Button>
            </>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <h3 className="text-lg font-bold">سجل الاستلامات</h3>
        <ListToolbar search={rq} onSearch={setRq} placeholder="بحث برقم الاستلام أو اسم المندوب" />
        {!receipts ? (
          <p className="py-8 text-center text-sm text-muted-foreground">جاري التحميل...</p>
        ) : !shownReceipts.length ? (
          <EmptyState title={receipts.length ? "لا توجد نتائج مطابقة" : "لا توجد استلامات بعد"} />
        ) : (
          <AccordionList>
            {shownReceipts.map((r: ReceiptRow) => (
              <AccordionCard
                key={r.id}
                icon={<PackageCheck className="size-4" />}
                title={`استلام #${r.receipt_no} · ${r.agents?.name ?? "—"}`}
                subtitle={`${fmtDate(r.occurred_at)} · ${r.total_pieces} قطعة`}
                badge={Number(r.remaining_amount) > 0 ? <StatusPill tone="info">متبقي</StatusPill> : <StatusPill tone="success">مسدد</StatusPill>}
                value={fmtEGP(r.net_due)}
              >
                <DetailGrid>
                  <CardField label="المندوب">{r.agents?.name}</CardField>
                  <CardField label="عدد القطع">{r.total_pieces}</CardField>
                  <CardField label="قيمة المنتجات">{fmtEGP(r.total_value)}</CardField>
                  <CardField label="الشحن">{fmtEGP(r.total_shipping)}</CardField>
                  <CardField label="الصافي المتوقع">{fmtEGP(r.net_due)}</CardField>
                  <CardField label="مدفوع مقدمًا">{fmtEGP(r.paid_amount)}</CardField>
                  <CardField label="المتبقي المتوقع">{fmtEGP(r.remaining_amount)}</CardField>
                </DetailGrid>
              </AccordionCard>
            ))}
          </AccordionList>
        )}
      </div>
    </div>
  );
}

function ReceiptOrderCard({ order: o, products, rate, checked, onCheck }: { order: Order; products: string[]; rate?: number | undefined; checked: boolean; onCheck: (c: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const zone = o.delivery_zones?.name ?? "—";
  const parts = zone.split(/\s*[-–—]\s*/);
  const gov = parts.length > 1 ? parts[0] : "—";
  const area = parts.length > 1 ? parts.slice(1).join(" - ") : zone;
  return (
    <div className={`rounded-2xl border bg-card p-3 ${checked ? "border-primary ring-1 ring-primary" : "border-border"}`}>
      <div className="flex items-start gap-3">
        <input type="checkbox" aria-label={`تحديد الطلب #${o.order_no}`} className="mt-1 size-5 shrink-0 accent-primary" checked={checked} onChange={(e) => onCheck(e.target.checked)} />
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <p className="truncate text-xs text-muted-foreground">طلب #{o.order_no}{o.order_reference ? ` · مرجع ${o.order_reference}` : ""}</p>
          <p className="truncate font-bold">{products.length ? products.join("، ") : "—"}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span>{gov} · {area}</span>
            <span className="font-bold text-foreground">{fmtEGP(o.total_amount)}</span>
          </div>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          التفاصيل <ChevronDown className={`mr-1 size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </Button>
      </div>
      {open && (
        <div className="mt-3 border-t pt-3">
          <DetailGrid>
            <CardField label="رقم الطلب">#{o.order_no}</CardField>
            {o.order_reference ? <CardField label="مرجع الطلب">{o.order_reference}</CardField> : null}
            <CardField label="المستفيد">{o.beneficiaries?.name ?? "—"}</CardField>
            <CardField label="الهاتف">{o.beneficiaries?.phone ?? "—"}</CardField>
            <CardField label="العنوان">{o.address ?? "—"}</CardField>
            <CardField label="الحالة">{ORDER_STATUS[o.status]}</CardField>
            <CardField label="الشحن (السارية)"><span className={rate === undefined ? "text-destructive" : ""}>{rate === undefined ? "لا توجد تعريفة" : fmtEGP(rate)}</span></CardField>
            {o.notes && <CardField label="ملاحظات">{o.notes}</CardField>}
          </DetailGrid>
        </div>
      )}
    </div>
  );
}
