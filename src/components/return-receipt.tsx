import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { fmtEGP } from "@/lib/dafter";
import { dafterRpc, newKey, useRefreshAll } from "@/lib/delivery";

export type ReceiptStatus = "pending_receipt" | "received";

/** اختيار إلزامي لحالة استلام المرتجع — بدون قيمة افتراضية */
export function ReceiptStatusPicker({ value, onChange }: { value: ReceiptStatus | ""; onChange: (v: ReceiptStatus) => void }) {
  const opts: { v: ReceiptStatus; label: string; hint: string }[] = [
    { v: "pending_receipt", label: "لم يتم استلامه", hint: "لا يدخل المخزن ولا التقفيل حتى يُستلم" },
    { v: "received", label: "تم استلامه", hint: "يدخل المخزن ويصبح مستحقًا للتقفيل" },
  ];
  return (
    <div className="space-y-2 rounded-md border p-3" role="radiogroup" aria-required="true">
      <Label>حالة الجزء المرتجع <span className="text-destructive">*</span></Label>
      <div className="grid gap-2 sm:grid-cols-2">
        {opts.map((o) => (
          <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
            className={cn("rounded-md border p-3 text-start text-sm transition-colors", value === o.v ? "border-primary bg-accent" : "hover:bg-muted")}>
            <span className="flex items-center gap-2 font-bold">
              <span className={cn("size-3 rounded-full border", value === o.v ? "border-primary bg-primary" : "border-muted-foreground")} />
              {o.label}
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">{o.hint}</span>
          </button>
        ))}
      </div>
      {!value && <p className="text-xs text-destructive">اختر حالة المرتجع قبل الاعتماد</p>}
    </div>
  );
}

export function ReceiptBadge({ status }: { status?: string | null | undefined }) {
  const pending = status === "pending_receipt";
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold", pending ? "bg-chart-4/20 text-secondary" : "bg-muted text-foreground")}>
      {pending ? "قيد الاستلام · معلّق" : "مستلم"}
    </span>
  );
}

export function MarkReceivedButton({ returnId, size = "sm" }: { returnId: string; size?: "sm" | "default" }) {
  const refresh = useRefreshAll();
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  async function go() {
    if (busy) return;
    if (!window.confirm("تأكيد استلام المرتجع؟ سيدخل المخزن ويصبح مستحقًا للتقفيل.")) return;
    setBusy(true);
    try {
      await dafterRpc("dafter_receive_return", { p_return_id: returnId, p_idempotency_key: key.current });
      toast.success("تم تسجيل استلام المرتجع");
      refresh();
    } catch { /* toast من dafterRpc */ } finally { setBusy(false); }
  }
  return <Button size={size} variant="outline" disabled={busy} onClick={go}>{busy ? "جارٍ..." : "تم الاستلام"}</Button>;
}

/** المرتجعات المعلقة لطلب معيّن مع زر الاستلام */
export function OrderPendingReturns({ orderId }: { orderId: string }) {
  const { data } = useQuery({
    queryKey: ["pending_returns", orderId],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase as any).from("order_returns").select("id, return_no, return_value, receipt_status").eq("order_id", orderId).eq("receipt_status", "pending_receipt");
      return (data ?? []) as { id: string; return_no: number; return_value: number }[];
    },
  });
  if (!data?.length) return null;
  return (
    <div className="space-y-1.5">
      {data.map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-2 rounded-md border border-dashed p-2">
          <span>مرتجع #{r.return_no} · {fmtEGP(r.return_value)} <ReceiptBadge status="pending_receipt" /></span>
          <MarkReceivedButton returnId={r.id} />
        </div>
      ))}
    </div>
  );
}
