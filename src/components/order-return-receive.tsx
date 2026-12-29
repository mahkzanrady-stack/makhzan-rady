import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { fmtEGP } from "@/lib/dafter";
import { ReceiptStatusPicker, type ReceiptStatus } from "@/components/return-receipt";
import { dafterRpc, newKey, useProductNames, useProgress, useRefreshAll, type Order } from "@/lib/delivery";

/**
 * استلام مرتجع من عهدة المندوب (كلي أو جزئي).
 * الجزئي: يُدخل يدويًا عدد القطع المرتجعة + المبلغ الذي حصّله المندوب من العميل.
 * الباقي بالعهدة يُسجَّل تسليمًا (يخرج من العهدة)، والمرتجع يعود للمخزن، وقيمة المرتجع = قيمة العهدة − المحصَّل.
 */
export function OrderReturnReceive({ order, mode, onClose }: { order: Order | null; mode: "full" | "partial"; onClose: () => void }) {
  const refresh = useRefreshAll();
  const { data: prog } = useProgress(order ? [order.id] : []);
  const { data: pnames } = useProductNames();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [collected, setCollected] = useState("");
  const [retShip, setRetShip] = useState("0");
  const [agentShare, setAgentShare] = useState("0");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptStatus | "">("");
  const delKey = useRef(newKey());
  const retKey = useRef(newKey());

  const rows = (prog ?? [])
    .map((p) => ({ ...p, avail: Number(p.received_qty) - Number(p.delivered_qty) - Number(p.returned_custody_qty) }))
    .filter((r) => r.avail > 0);
  const custodyValue = rows.reduce((s, r) => s + r.avail * Number(r.unit_price), 0);
  const retQty = (r: (typeof rows)[number]) => (mode === "full" ? r.avail : Number(qty[r.order_item_id] || 0));
  const returnedValue = rows.reduce((s, r) => s + retQty(r) * Number(r.unit_price), 0);

  function reset() {
    setQty({}); setCollected(""); setRetShip("0"); setAgentShare("0"); setNotes(""); setReceipt("");
    delKey.current = newKey(); retKey.current = newKey();
  }

  async function submit() {
    if (!order) return;
    if (!receipt) { toast.error("حدد حالة المرتجع: تم استلامه أم لا"); return; }
    if (!rows.length) { toast.error("لا توجد قطع بعهدة المندوب لهذا الطلب"); return; }
    const ret = rows.map((r) => ({ order_item_id: r.order_item_id, quantity: retQty(r), avail: r.avail }));
    if (ret.some((i) => i.quantity < 0 || i.quantity > i.avail)) { toast.error("الكمية المرتجعة أكبر من المتاح بالعهدة"); return; }
    const retItems = ret.filter((i) => i.quantity > 0);
    if (!retItems.length) { toast.error("حدد قطعة مرتجعة واحدة على الأقل"); return; }
    const delItems = ret.map((i) => ({ order_item_id: i.order_item_id, quantity: i.avail - i.quantity })).filter((i) => i.quantity > 0);
    const rs = Number(retShip || 0), as = Number(agentShare || 0);
    if (rs < 0 || as < 0 || as > rs) { toast.error("قيم الشحن غير صحيحة"); return; }

    let manual: number | null = null;
    if (mode === "partial") {
      if (collected.trim() === "") { toast.error("اكتب المبلغ الذي حصّله المندوب"); return; }
      const c = Number(collected);
      if (!Number.isFinite(c) || c < 0) { toast.error("المبلغ المحصَّل غير صحيح"); return; }
      if (c > custodyValue) { toast.error("المبلغ المحصَّل أكبر من قيمة البضاعة بالعهدة"); return; }
      manual = custodyValue - c;
      if (!delItems.length && c > 0) { toast.error("كل القطع مرتجعة — المحصَّل لازم يكون صفر، أو استخدم مرتجع كلي"); return; }
    }

    setBusy(true);
    try {
      // التسليم + المرتجع في عملية واحدة: إما ينجحا معًا أو لا يُحفظ شيء
      await dafterRpc("dafter_record_custody_return", {
        p_order_id: order.id,
        p_delivery_items: delItems, p_delivery_key: delKey.current,
        p_return_items: retItems.map(({ order_item_id, quantity }) => ({ order_item_id, quantity })),
        p_return_key: retKey.current, p_receipt_status: receipt,
        p_return_shipping: rs, p_agent_shipping_share: as,
        p_notes: notes || null, p_return_value: manual,
      });
      toast.success(mode === "full" ? "تم استلام المرتجع الكلي" : "تم استلام المرتجع الجزئي");
      reset(); refresh(); onClose();
    } catch { /* toast من dafterRpc */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={!!order} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" dir="rtl">
        <DialogHeader><DialogTitle>{mode === "full" ? "تم استلام المرتجع الكلي" : "تم استلام المرتجع الجزئي"} — طلب #{order?.order_no}{order?.order_reference ? ` · مرجع ${order.order_reference}` : ""}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <Table>
            <TableHeader><TableRow>
              <TableHead>المنتج</TableHead><TableHead>السعر</TableHead><TableHead>بالعهدة</TableHead><TableHead>القطع المستلمة من المندوب</TableHead><TableHead>القطع المسلّمة للعميل</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.order_item_id}>
                  <TableCell>{pnames?.get(r.product_id)?.name}</TableCell><TableCell>{fmtEGP(r.unit_price)}</TableCell><TableCell>{r.avail}</TableCell>
                  <TableCell>{mode === "full" ? r.avail : (
                    <Input type="number" min={0} max={r.avail} className="w-24" value={qty[r.order_item_id] ?? ""} onChange={(e) => setQty({ ...qty, [r.order_item_id]: e.target.value })} />
                  )}</TableCell>
                  <TableCell>{mode === "full" ? 0 : (
                    <Input type="number" min={0} max={r.avail} className="w-24" value={qty[r.order_item_id] === undefined ? "" : String(Math.max(0, r.avail - retQty(r)))} placeholder={String(r.avail)} onChange={(e) => { const d = Math.min(r.avail, Math.max(0, Number(e.target.value || 0))); setQty({ ...qty, [r.order_item_id]: String(r.avail - d) }); }} />
                  )}</TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">لا توجد قطع بعهدة المندوب</TableCell></TableRow>}
            </TableBody>
          </Table>
          <p className="text-sm">قيمة البضاعة بالعهدة: <b>{fmtEGP(custodyValue)}</b> · قيمة المرتجع بالأسعار: <b>{fmtEGP(returnedValue)}</b></p>
          {mode === "partial" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label>المبلغ المحصّل من المندوب</Label>
                <Input type="number" min={0} value={collected} placeholder={String(custodyValue - returnedValue)} onChange={(e) => setCollected(e.target.value)} /></div>
              <div className="self-end text-sm text-muted-foreground">
                صافي ما يخصنا = المحصَّل − الشحن العادي (يُحسب تلقائيًا عند الاعتماد)
              </div>
            </div>
          )}
          <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
            <div><Label className="text-xs">شحن على الراسل (يدوي حسب الاتفاق — اتركه صفر لو لا يوجد)</Label><Input type="number" min={0} value={retShip} onChange={(e) => setRetShip(e.target.value)} /></div>
            <div><Label className="text-xs">ما يتحمله المندوب منه</Label><Input type="number" min={0} value={agentShare} onChange={(e) => setAgentShare(e.target.value)} /></div>
            <div><Label className="text-xs">ملاحظات</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          <p className="text-xs text-muted-foreground">الشحن العادي يُخصم تلقائيًا مرة واحدة مع أول تسليم. شحن على الراسل مبلغ منفصل لا يُحسب تلقائيًا.</p>
          <p className="text-xs text-muted-foreground">القطع المرتجعة ترجع للمخزن عند استلامها فقط، والباقي يُسجَّل تسليمًا للعميل ويخرج من عهدة المندوب، وتُزال علامة «لم يتم استلامه» تلقائيًا.</p>
          <ReceiptStatusPicker value={receipt} onChange={setReceipt} />
          <Button disabled={busy || !rows.length || !receipt} onClick={submit}>اعتماد</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
