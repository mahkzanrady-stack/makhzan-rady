import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { setOrderShippingFn } from "@/lib/integrations/shipping.functions";
import { useRefreshAll, type Order } from "@/lib/delivery";
export function OrderShippingDialog({ order, onClose }: { order: Order | null; onClose: () => void }) {
  const [amount,setAmount] = useState("");
  const [busy,setBusy] = useState(false);
  const save = useServerFn(setOrderShippingFn);
  const refresh = useRefreshAll();
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!order || !amount.trim()) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 0) return;
    setBusy(true);
    try { await save({ data: { orderId: order.id, amount: value } }); refresh(); toast.success("تم تحديد الشحن في دفتر"); onClose(); }
    catch { toast.error("تعذر حفظ الشحن؛ تحقق من أن الطلب لم يخرج للتوصيل."); }
    finally { setBusy(false); }
  }
  return <Dialog open={Boolean(order)} onOpenChange={(open) => !open && onClose()}><DialogContent dir="rtl"><DialogHeader><DialogTitle>تحديد الشحن · طلب #{order?.order_no}{order?.order_reference ? ` · مرجع ${order.order_reference}` : ""}</DialogTitle></DialogHeader><form onSubmit={submit} className="space-y-4"><Label htmlFor="order-shipping-amount">تكلفة الشحن (جنيه)</Label><Input id="order-shipping-amount" type="number" min="0" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} /><Button type="submit" disabled={busy || !amount.trim()}>{busy ? "جارٍ الحفظ…" : "حفظ الشحن"}</Button></form></DialogContent></Dialog>;
}
