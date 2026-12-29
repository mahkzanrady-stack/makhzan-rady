import { Fragment, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { fmtEGP, fmtDate } from "@/lib/dafter";
import { LEDGER_TYPE, ORDER_STATUS, balanceLabel, dafterRpc, newKey, useOrders, useRefreshAll } from "@/lib/delivery";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
type Preview = { net_operations_value?: number; gross_value?: number; shipping_total?: number; legacy_total?: number; carried_balance: number; orders_value: number; orders_shipping: number; returns_value: number; returns_full_value?: number; returns_partial_value?: number; returns_shipping: number; sender_shipping_total?: number; agent_return_shipping_share?: number; adjustments_total: number; discounts_total?: number; penalties_total?: number; manual_adjustments_total?: number; other_settlements_total?: number; payments_total: number; payments_in_total?: number; payments_out_total?: number; entries_count: number; total_due: number; pending_returns_value?: number; pending_returns_count?: number; pending_hold_value?: number; collectible_due?: number };
type Closing = { id: string; closing_no: number; occurred_at: string; total_due: number; settled_amount: number; remaining_balance: number; carried_balance?: number; reversed_at?: string | null; reversal_reason?: string | null };
type DetailRow = { id: string; entry_type: string; amount: number; description: string | null; occurred_at: string };

function ClosingDetail({ closingId }: { closingId: string }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ["closing_detail", closingId],
    queryFn: async () => {
      const { data, error } = await db.rpc("dafter_closing_detail", { p_closing_id: closingId });
      if (error) throw error;
      return (data ?? []) as DetailRow[];
    },
  });
  if (isLoading) return <p className="text-sm text-muted-foreground">جاري التحميل…</p>;
  if (error) return <p className="text-sm text-destructive">{(error as Error).message}</p>;
  const sums: Record<string, number> = {};
  for (const r of data ?? []) {
    const k = r.entry_type === "return_shipping" ? (r.amount < 0 ? "شحن على الراسل" : "حصة المندوب من شحن المرتجع") : (LEDGER_TYPE[r.entry_type] ?? r.entry_type);
    sums[k] = (sums[k] ?? 0) + Number(r.amount);
  }
  return (
    <div className="space-y-2 text-sm">
      <div className="grid gap-1 sm:grid-cols-2">
        {Object.entries(sums).map(([k, v]) => <div key={k} className="flex justify-between rounded border px-2 py-1"><span>{k}</span><span>{v >= 0 ? "+" : "−"} {fmtEGP(Math.abs(v))}</span></div>)}
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>النوع</TableHead><TableHead>التاريخ</TableHead><TableHead>القيمة</TableHead><TableHead>الوصف</TableHead><TableHead>ID</TableHead></TableRow></TableHeader>
        <TableBody>
          {(data ?? []).map((r) => (
            <TableRow key={r.id}><TableCell>{LEDGER_TYPE[r.entry_type] ?? r.entry_type}</TableCell><TableCell>{fmtDate(r.occurred_at)}</TableCell>
              <TableCell>{r.amount >= 0 ? "+" : "−"} {fmtEGP(Math.abs(r.amount))}</TableCell><TableCell>{r.description ?? "—"}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{r.id.slice(0, 8)}</TableCell></TableRow>
          ))}
          {!data?.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">لا توجد قيود</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
  );
}

export function AgentClosing({ agentId, history }: { agentId: string; history: Closing[] }) {
  const { data: orders } = useOrders();
  const refresh = useRefreshAll();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [settled, setSettled] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const keyRef = useRef(newKey());

  const eligible = (orders ?? []).filter((o) => o.agent_id === agentId && o.settlement_status === "due");
  const ids = [...sel].filter((id) => eligible.some((o) => o.id === id)).sort();
  // صافي كل طلب المفتوح للتقفيل (من قاعدة البيانات)
  const { data: fin } = useQuery({
    queryKey: ["order_financials", agentId],
    queryFn: async () => {
      const { data, error } = await db.from("order_financials").select("order_id, open_net").eq("agent_id", agentId);
      if (error) throw error;
      return new Map<string, { open_net: number }>((data ?? []).map((r: { order_id: string; open_net: number }) => [r.order_id, r]));
    },
  });

  // المعاينة محسوبة بالكامل في قاعدة البيانات، والاعتماد يعيد الحساب من جديد
  const { data: pv } = useQuery({
    queryKey: ["closing_preview", agentId, ids.join(",")],
    queryFn: async () => {
      const { data, error } = await db.rpc("dafter_closing_preview", { p_agent_id: agentId, p_order_ids: ids });
      if (error) throw error;
      return data as Preview;
    },
  });

  // البنود المالية المفتوحة (غير مقفلة) كل بند بمعرفه وتاريخه وسببه
  const { data: openItems } = useQuery({
    queryKey: ["closing_open_items", agentId],
    queryFn: async () => {
      const { data, error } = await db.from("agent_ledger").select("id, entry_type, amount, description, occurred_at, user_id")
        .eq("agent_id", agentId).is("closing_id", null).is("superseded_at", null)
        .in("entry_type", ["discount", "penalty", "adjustment", "settlement", "payment_in", "payment_out", "sender_shipping"])
        .order("occurred_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as { id: string; entry_type: string; amount: number; description: string | null; occurred_at: string; user_id: string | null }[];
    },
  });

  const due = Number(pv?.total_due ?? 0);
  const hold = Number(pv?.pending_hold_value ?? 0);
  const collectible = due > 0 ? Math.max(0, Number(pv?.collectible_due ?? due)) : Math.abs(due);
  const s = Number(settled || 0);

  async function submit() {
    // التحقق النهائي (المبلغ أكبر من المستحق / لا يوجد ما يُقفَّل / طلب غير مؤهل) يتم في قاعدة البيانات وتظهر رسالتها كما هي
    if (!Number.isFinite(s)) { toast.error("المبلغ المسدد غير صحيح"); return; }
    if (!confirm(`تأكيد التقفيل؟ المطلوب تحصيله ${fmtEGP(collectible)} — المسدد ${fmtEGP(s)}`)) return;
    setBusy(true);
    try {
      await dafterRpc("dafter_create_closing", { p_agent_id: agentId, p_order_ids: ids, p_settled_amount: s, p_idempotency_key: keyRef.current, p_notes: notes || null });
      toast.success("تم اعتماد التقفيل");
      keyRef.current = newKey(); setSel(new Set()); setSettled(""); setNotes("");
      refresh();
    } catch { /* الرسالة الحقيقية ظهرت من dafterRpc */ } finally { setBusy(false); }
  }

  const n = (v: number | undefined) => Number(v ?? 0);
  // الرقم الأساسي = صافي العمليات (قيمة المسلَّم − الشحن). القيمة الإجمالية والشحن تفاصيل للعرض فقط
  const rowsPv: [string, number][] = pv ? [
    ["رصيد مُرحّل من تقفيلات سابقة", n(pv.carried_balance)],
    ["صافي عمليات التوصيل", n(pv.net_operations_value)],
    ["قيود سابقة (نموذج قديم)", n(pv.legacy_total)],
    ["مرتجعات بعد التسليم / فروق مرتجع", n(pv.returns_value)],
    ["شحن على الراسل (يدوي — مستحق للمندوب)", n(pv.sender_shipping_total)],
    ["خصومات", n(pv.discounts_total)],
    ["غرامات", n(pv.penalties_total)],
    ["تعديلات مالية", n(pv.manual_adjustments_total)],
    ["تسويات أخرى", n(pv.other_settlements_total)],
    ["تحصيلات من المندوب", n(pv.payments_in_total)],
    ["مدفوعات للمندوب", n(pv.payments_out_total)],
  ].filter(([k, v]) => v !== 0 || k === "صافي عمليات التوصيل") as [string, number][] : [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>تقفيل جديد</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">اختار الطلبات المستحقة. يمكن تقفيل جزء وترك الباقي لاحقًا. الخصومات والغرامات والتحصيلات غير المقفلة تدخل تلقائيًا.</p>
          {n(pv?.pending_returns_count) > 0 && <p className="rounded-md border border-dashed bg-chart-4/10 p-2 text-sm">مرتجعات قيد الاستلام (معلّقة، خارج هذا التقفيل): <b>{n(pv?.pending_returns_count)}</b> · {fmtEGP(n(pv?.pending_returns_value))} — تدخل تقفيلًا لاحقًا بعد استلامها.</p>}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead><input type="checkbox" checked={eligible.length > 0 && ids.length === eligible.length} onChange={(e) => setSel(e.target.checked ? new Set(eligible.map((o) => o.id)) : new Set())} /></TableHead>
                <TableHead>رقم</TableHead><TableHead>التاريخ</TableHead><TableHead>المستفيد</TableHead><TableHead>المنطقة</TableHead><TableHead>الحالة</TableHead><TableHead>الصافي المفتوح</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {eligible.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell><input type="checkbox" checked={sel.has(o.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(o.id); else n.delete(o.id); setSel(n); }} /></TableCell>
                    <TableCell>#{o.order_no}{o.order_reference ? <span className="block text-xs text-muted-foreground">مرجع: {o.order_reference}</span> : null}</TableCell><TableCell>{fmtDate(o.occurred_at)}</TableCell><TableCell>{o.beneficiaries?.name}</TableCell>
                    <TableCell>{o.delivery_zones?.name}</TableCell><TableCell>{ORDER_STATUS[o.status]}</TableCell>
                    <TableCell><b>{fmtEGP(Number(fin?.get(o.id)?.open_net ?? 0))}</b> <span className="text-xs text-muted-foreground">(منتجات {fmtEGP(o.total_amount)})</span></TableCell>
                  </TableRow>
                ))}
                {!eligible.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">لا توجد طلبات مستحقة للتقفيل</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
          {pv && (
            <div className="rounded-md border p-4 text-sm">
              {n(pv.gross_value) !== 0 && (
                <p className="mb-2 rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
                  تفاصيل: قيمة المنتجات المسلّمة {fmtEGP(n(pv.gross_value))} − الشحن {fmtEGP(n(pv.shipping_total))} = صافي {fmtEGP(n(pv.net_operations_value))}
                </p>
              )}
              {rowsPv.map(([k, v]) => (
                <div key={k} className="flex justify-between border-b py-1 last:border-0"><span>{k}</span><span>{v >= 0 ? "+" : "−"} {fmtEGP(Math.abs(v))}</span></div>
              ))}
              <div className="mt-2 flex justify-between text-base font-bold">
                <span>صافي المستحق</span><span>{fmtEGP(Math.abs(due))} — {due > 0 ? "عليه (يسدده لنا)" : due < 0 ? "له (نسدده له)" : "متزن"}</span>
              </div>
              {hold > 0 && due > 0 && (<>
                <div className="flex justify-between py-1 text-muted-foreground"><span>مرتجع معلّق ما زال مع المندوب (لا يُحصَّل الآن)</span><span>− {fmtEGP(hold)}</span></div>
                <div className="flex justify-between text-base font-bold"><span>المطلوب تحصيله الآن</span><span>{fmtEGP(collectible)}</span></div>
                <p className="text-xs text-muted-foreground">قيمة المرتجع المعلّق تبقى رصيدًا مُرحّلًا وتُسوّى تلقائيًا عند استلامه.</p>
              </>)}
            </div>
          )}
          {!!openItems?.length && (
            <div className="overflow-x-auto">
              <p className="mb-1 text-sm font-medium">البنود المالية التي ستدخل التقفيل</p>
              <Table>
                <TableHeader><TableRow><TableHead>النوع</TableHead><TableHead>التاريخ</TableHead><TableHead>القيمة</TableHead><TableHead>السبب</TableHead><TableHead>ID</TableHead></TableRow></TableHeader>
                <TableBody>
                  {openItems.map((it) => (
                    <TableRow key={it.id}>
                      <TableCell>{LEDGER_TYPE[it.entry_type] ?? it.entry_type}</TableCell><TableCell>{fmtDate(it.occurred_at)}</TableCell>
                      <TableCell>{it.amount >= 0 ? "+" : "−"} {fmtEGP(Math.abs(it.amount))}</TableCell>
                      <TableCell>{it.description ?? "—"}</TableCell><TableCell className="text-xs text-muted-foreground">{it.id.slice(0, 8)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label>المبلغ المدفوع الآن</Label><Input type="number" min={0} value={settled} onChange={(e) => setSettled(e.target.value)} /></div>
            <div><Label>ملاحظات</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          <p className="text-sm">المتبقي (يُرحّل): <b>{fmtEGP(Math.max(0, Math.abs(due) - s))}</b></p>
          <Button disabled={busy} onClick={submit}>اعتماد التقفيل</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>سجل التقفيلات</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>رقم</TableHead><TableHead>التاريخ</TableHead><TableHead>مُرحّل سابق</TableHead><TableHead>المستحق</TableHead><TableHead>المسدد</TableHead><TableHead>المتبقي</TableHead><TableHead>الحالة</TableHead><TableHead></TableHead></TableRow></TableHeader>
            <TableBody>
              {history.map((c) => (
                <Fragment key={c.id}>
                  <TableRow className={c.reversed_at ? "opacity-60" : ""}>
                    <TableCell>#{c.closing_no}</TableCell><TableCell>{fmtDate(c.occurred_at)}</TableCell>
                    <TableCell>{fmtEGP(Math.abs(Number(c.carried_balance ?? 0)))}</TableCell>
                    <TableCell>{fmtEGP(Math.abs(c.total_due))} {balanceLabel(c.total_due)}</TableCell><TableCell>{fmtEGP(c.settled_amount)}</TableCell>
                    <TableCell>{fmtEGP(Math.abs(c.remaining_balance))} {balanceLabel(c.remaining_balance)}</TableCell>
                    <TableCell>{c.reversed_at ? <span className="text-destructive" title={c.reversal_reason ?? ""}>معكوس {fmtDate(c.reversed_at)}{c.reversal_reason ? ` — ${c.reversal_reason}` : ""}</span> : "معتمد"}</TableCell>
                    <TableCell><Button size="sm" variant="outline" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "إخفاء" : "التفاصيل"}</Button></TableCell>
                  </TableRow>
                  {open === c.id && <TableRow><TableCell colSpan={8}><ClosingDetail closingId={c.id} /></TableCell></TableRow>}
                </Fragment>
              ))}
              {!history.length && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">لا توجد تقفيلات</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
