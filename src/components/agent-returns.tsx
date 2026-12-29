import { useRef, useState } from "react";
import { ReceiptStatusPicker, ReceiptBadge, MarkReceivedButton, type ReceiptStatus } from "@/components/return-receipt";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Undo2 } from "lucide-react";
import { AccordionCard, AccordionList, CardField, DetailGrid, EmptyState } from "@/components/data-cards";
import { fmtEGP, fmtDate } from "@/lib/dafter";
import { ORDER_STATUS, dafterRpc, newKey, selectCls, useOrders, useProductNames, useProgress, useRefreshAll } from "@/lib/delivery";

export type Ret = { id: string; return_no: number; occurred_at: string; orders?: { order_no: number; order_reference?: string | null; beneficiaries?: { name: string } | null } | null; agents?: { name: string } | null; notes?: string | null; source: string; return_value: number; return_shipping: number; agent_shipping_share: number; receipt_status?: string };

export function AgentReturns({ agentId, history, hideHistory }: { agentId: string; history: Ret[]; hideHistory?: boolean }) {
  const { data: orders } = useOrders();
  const { data: pnames } = useProductNames();
  const refresh = useRefreshAll();
  const [orderId, setOrderId] = useState("");
  const [source, setSource] = useState<"custody" | "delivered">("custody");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [retShip, setRetShip] = useState("0");
  const [agentShare, setAgentShare] = useState("0");
  const [notes, setNotes] = useState("");
  const [manualValue, setManualValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptStatus | "">("");
  const keyRef = useRef(newKey());

  const agentOrders = (orders ?? []).filter((o) => o.agent_id === agentId && !["new", "postponed", "assigned", "cancelled"].includes(o.status));
  const [benId, setBenId] = useState("");
  const bens = [...new Map(agentOrders.filter((o) => o.beneficiary_id).map((o) => [o.beneficiary_id as string, o.beneficiaries?.name ?? "—"])).entries()];
  const benOrders = agentOrders.filter((o) => o.beneficiary_id === benId);
  const order = benOrders.find((o) => o.id === orderId) ?? null;
  const { data: prog } = useProgress(order ? [order.id] : []);
  const { data: orderShip = 0 } = useQuery({
    queryKey: ["order-ship", order?.id],
    enabled: !!order,
    queryFn: async () => {
      const { data } = await supabase.from("agent_receipt_orders").select("shipping_amount").eq("order_id", order!.id).maybeSingle();
      return Number(data?.shipping_amount ?? 0);
    },
  });
  const rows = (prog ?? []).map((p) => ({
    ...p,
    avail: source === "custody"
      ? Number(p.received_qty) - Number(p.delivered_qty) - Number(p.returned_custody_qty)
      : Number(p.delivered_qty) - Number(p.returned_delivered_qty),
  }));
  const value = rows.reduce((s, r) => s + Number(qty[r.order_item_id] || 0) * Number(r.unit_price), 0);
  const isPartial = rows.some((r) => r.avail > 0 && Number(qty[r.order_item_id] || 0) < r.avail);

  async function submit() {
    if (!order) { toast.error("اختار الطلب"); return; }
    const items = rows.map((r) => ({ order_item_id: r.order_item_id, quantity: Number(qty[r.order_item_id] || 0), avail: r.avail })).filter((i) => i.quantity > 0);
    if (!receipt) { toast.error("حدد حالة المرتجع: تم استلامه أم لا"); return; }
    if (!items.length) { toast.error("حدد كمية مرتجعة واحدة على الأقل"); return; }
    if (items.some((i) => i.quantity > i.avail)) { toast.error("الكمية المرتجعة أكبر من القابلة للإرجاع"); return; }
    const rs = Number(retShip || 0), as = Number(agentShare || 0);
    if (rs < 0 || as < 0) { toast.error("قيم الشحن لا تكون سالبة"); return; }
    if (as > rs) { toast.error("حصة المندوب أكبر من شحن المرتجع"); return; }
    let manual: number | null = null;
    if (isPartial) {
      if (manualValue.trim() === "") { toast.error("اكتب قيمة المرتجع الجزئي يدويًا"); return; }
      manual = Number(manualValue);
      if (!Number.isFinite(manual) || manual < 0) { toast.error("قيمة المرتجع غير صحيحة"); return; }
    }
    setBusy(true);
    try {
      await dafterRpc("dafter_create_return", {
        p_order_id: order.id, p_source: source, p_items: items.map(({ order_item_id, quantity }) => ({ order_item_id, quantity })),
        p_idempotency_key: keyRef.current, p_return_shipping: rs, p_agent_shipping_share: as, p_notes: notes || null, p_return_value: manual, p_receipt_status: receipt,
      });
      toast.success("تم اعتماد المرتجع");
      keyRef.current = newKey(); setOpen(false); setQty({}); setRetShip("0"); setAgentShare("0"); setNotes(""); setManualValue(""); setReceipt("");
      refresh();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>مرتجع جديد (كلي أو جزئي)</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div><Label>المستفيد</Label>
            <select className={selectCls} value={benId} onChange={(e) => { setBenId(e.target.value); setOrderId(""); setQty({}); }}>
              <option value="">اختار المستفيد أولًا</option>
              {bens.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
          {benId && <div><Label>الطلب</Label>
            <select className={selectCls} value={orderId} onChange={(e) => { setOrderId(e.target.value); setQty({}); }}>
              <option value="">اختار الطلب</option>
              {benOrders.map((o) => <option key={o.id} value={o.id}>#{o.order_no}{o.order_reference ? ` · مرجع ${o.order_reference}` : ""} · {fmtDate(o.occurred_at)} · {fmtEGP(o.total_amount)} · {ORDER_STATUS[o.status]} · {o.beneficiaries?.name}</option>)}
            </select>
            {!agentOrders.length && <p className="mt-1 text-xs text-muted-foreground">لا توجد طلبات مستلمة مع هذا المندوب</p>}
          </div>}
          {order && <Button onClick={() => setOpen(true)}>فتح نافذة المرتجع للطلب #{order.order_no}{order.order_reference ? ` · مرجع ${order.order_reference}` : ""}</Button>}
          {order && (
            <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto" dir="rtl">
              <DialogHeader><DialogTitle>مرتجع طلب #{order.order_no}{order.order_reference ? ` · مرجع ${order.order_reference}` : ""} · {order.beneficiaries?.name}</DialogTitle></DialogHeader>
              <div className="space-y-4">
              <div><Label>مصدر المرتجع</Label>
                <select className={selectCls} value={source} onChange={(e) => { setSource(e.target.value as typeof source); setQty({}); }}>
                  <option value="custody">من عهدة المندوب (لم يُسلَّم للعميل)</option>
                  <option value="delivered">بعد التسليم للعميل</option>
                </select></div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>المنتج</TableHead><TableHead>السعر</TableHead><TableHead>الأصلية</TableHead><TableHead>المُسلَّمة</TableHead>
                    <TableHead>مرتجع سابقًا من العهدة</TableHead><TableHead>مرتجع سابقًا بعد التسليم</TableHead><TableHead>المتاح</TableHead><TableHead>المستلم الآن</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.order_item_id}>
                        <TableCell>{pnames?.get(r.product_id)?.name}</TableCell><TableCell>{fmtEGP(r.unit_price)}</TableCell>
                        <TableCell>{Number(r.quantity ?? 0)}</TableCell><TableCell>{Number(r.delivered_qty)}</TableCell>
                        <TableCell>{Number(r.returned_custody_qty)}</TableCell><TableCell>{Number(r.returned_delivered_qty)}</TableCell>
                        <TableCell>{r.avail}</TableCell>
                        <TableCell><Input type="number" min={0} max={r.avail} disabled={r.avail <= 0} value={qty[r.order_item_id] ?? ""} onChange={(e) => setQty({ ...qty, [r.order_item_id]: e.target.value })} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ReceiptStatusPicker value={receipt} onChange={setReceipt} />
              <Button variant="outline" size="sm" onClick={() => setQty(Object.fromEntries(rows.map((r) => [r.order_item_id, String(Math.max(0, r.avail))])))}>مرتجع كلي (كل المتاح)</Button>
              <div className="rounded-md border p-3 space-y-2">
                <Label>شحن على الراسل (تعويض يدوي للمندوب حسب الاتفاق)</Label>
                <p className="text-xs text-muted-foreground">مبلغ استثنائي منفصل عن الشحن العادي، يُكتب يدويًا فقط عندما يكون السبب من جانبنا. اتركه صفر لو لا يوجد.{orderShip ? ` (للمرجع فقط: الشحن العادي لهذا الطلب ${fmtEGP(orderShip)})` : ""}</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div><Label className="text-xs">المبلغ (أو حسب الاتفاق)</Label><Input type="number" min={0} value={retShip} onChange={(e) => setRetShip(e.target.value)} /></div>
                  <div><Label className="text-xs">ما يتحمله المندوب منه</Label><Input type="number" min={0} value={agentShare} onChange={(e) => setAgentShare(e.target.value)} /></div>
                  <div><Label className="text-xs">ملاحظات / سبب التقصير</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                </div>
              </div>
              {isPartial ? (
                <div className="max-w-xs"><Label>قيمة المرتجع الجزئي (يدوي)</Label>
                  <Input type="number" min={0} value={manualValue} placeholder={String(value)} onChange={(e) => setManualValue(e.target.value)} />
                  <p className="mt-1 text-xs text-muted-foreground">القيمة حسب الأسعار: {fmtEGP(value)}</p></div>
              ) : <p className="text-sm">قيمة المرتجع: <b>{fmtEGP(value)}</b></p>}
              <Button disabled={busy} onClick={submit}>اعتماد المرتجع</Button>
              </div>
            </DialogContent>
            </Dialog>
          )}
        </CardContent>
      </Card>

      {!hideHistory && (
        <div className="space-y-3">
          <h3 className="text-lg font-bold">سجل المرتجعات</h3>
          <ReturnsHistory rows={history} />
        </div>
      )}
    </div>
  );
}

/** سجل المرتجعات بنفس أسلوب الـAccordion المستخدم في الاستلامات والطلبات */
export function ReturnsHistory({ rows, showAgent }: { rows: Ret[]; showAgent?: boolean }) {
  if (!rows.length) return <EmptyState title="لا توجد مرتجعات" />;
  return (
    <AccordionList>
      {rows.map((r) => (
        <AccordionCard
          key={r.id}
          icon={<Undo2 className="size-4" />}
          title={`مرتجع #${r.return_no} · طلب #${r.orders?.order_no ?? "—"}${r.orders?.order_reference ? ` · مرجع ${r.orders.order_reference}` : ""}`}
          subtitle={`${fmtDate(r.occurred_at)} · ${r.source === "custody" ? "من العهدة" : "بعد التسليم"}${showAgent && r.agents?.name ? ` · ${r.agents.name}` : ""}`}
          badge={<ReceiptBadge status={r.receipt_status} />}
          value={fmtEGP(r.return_value)}
          actions={r.receipt_status === "pending_receipt" ? <MarkReceivedButton returnId={r.id} /> : undefined}
        >
          <DetailGrid>
            {showAgent && <CardField label="المندوب">{r.agents?.name ?? "—"}</CardField>}
            <CardField label="الطلب">#{r.orders?.order_no ?? "—"}{r.orders?.order_reference ? ` · مرجع ${r.orders.order_reference}` : ""}</CardField>
            {r.orders?.beneficiaries?.name ? <CardField label="العميل">{r.orders.beneficiaries.name}</CardField> : null}
            <CardField label="المصدر">{r.source === "custody" ? "من العهدة" : "بعد التسليم"}</CardField>
            <CardField label="قيمة المرتجع">{fmtEGP(r.return_value)}</CardField>
            <CardField label="شحن المرتجع">{fmtEGP(r.return_shipping)}</CardField>
            <CardField label="على المندوب">{fmtEGP(r.agent_shipping_share)}</CardField>
            {r.notes ? <CardField label="ملاحظات" className="col-span-2">{r.notes}</CardField> : null}
          </DetailGrid>
        </AccordionCard>
      ))}
    </AccordionList>
  );
}
