import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ArrowRight } from "lucide-react";
import { fmtDate, fmtEGP } from "@/lib/dafter";

export const Route = createFileRoute("/_authenticated/supplier/$supplierId")({
  head: () => ({
    meta: [
      { title: "صفحة المورد | dafter" },
      { name: "description", content: "بيانات المورد ومشترياته ومرتجعاته ومدفوعاته وكشف حسابه." },
      { property: "og:title", content: "صفحة المورد | dafter" },
      { property: "og:description", content: "بيانات المورد ومشترياته ومرتجعاته ومدفوعاته وكشف حسابه." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SupplierPage,
});

const TYPE_LABELS: Record<string, string> = {
  purchase: "مشتريات",
  purchase_return: "مرتجع شراء",
  supplier_payment: "دفعة للمورد",
  opening_balance: "رصيد افتتاحي",
};

type Op = {
  id: string; operation_no: number; type: string; status: string; total_amount: number; paid_amount: number;
  remaining_amount: number; reference: string | null; notes: string | null; occurred_at: string;
};

function SupplierPage() {
  const { supplierId } = Route.useParams();

  const { data, isLoading } = useQuery({
    queryKey: ["supplier", supplierId],
    queryFn: async () => {
      const [ben, ops, eff] = await Promise.all([
        supabase.from("beneficiaries").select("id, name, kind, phone, notes, is_active, created_at").eq("id", supplierId).maybeSingle(),
        supabase.from("operations").select("id, operation_no, type, status, total_amount, paid_amount, remaining_amount, reference, notes, occurred_at")
          .eq("beneficiary_id", supplierId).order("occurred_at", { ascending: false }).limit(1000),
        supabase.from("party_effects").select("id, operation_id, kind, amount_delta, occurred_at")
          .eq("beneficiary_id", supplierId).order("occurred_at", { ascending: true }).limit(5000),
      ]);
      if (ben.error) throw ben.error;
      if (ops.error) throw ops.error;
      if (eff.error) throw eff.error;
      const opIds = (ops.data ?? []).filter((o) => o.type === "purchase" || o.type === "purchase_return").map((o) => o.id);
      let items: { operation_id: string; product_id: string; quantity: number; unit_price: number; total_price: number; products: { name: string } | null }[] = [];
      if (opIds.length) {
        const r = await supabase.from("operation_items").select("operation_id, product_id, quantity, unit_price, total_price, products(name)").in("operation_id", opIds);
        if (r.error) throw r.error;
        items = (r.data ?? []) as typeof items;
      }
      return { ben: ben.data, ops: (ops.data ?? []) as Op[], effects: eff.data ?? [], items };
    },
  });

  if (isLoading) return <p className="text-muted-foreground">جاري التحميل...</p>;
  if (!data?.ben) return <p className="text-muted-foreground">المورد غير موجود.</p>;

  const { ben, ops, effects, items } = data;
  const active = ops.filter((o) => o.status === "active");
  const sum = (t: string, k: keyof Op = "total_amount") => active.filter((o) => o.type === t).reduce((s, o) => s + Number(o[k] || 0), 0);
  // الرصيد من party_effects فقط (مصدر الحقيقة): موجب = مستحق للمورد
  const payable = effects.filter((e) => e.kind === "supplier_payable").reduce((s, e) => s + Number(e.amount_delta || 0), 0);
  const opById = new Map(ops.map((o) => [o.id, o]));
  let running = 0;
  const ledger = effects.map((e) => { running += Number(e.amount_delta || 0); return { ...e, running, op: opById.get(e.operation_id) }; }).reverse();

  const products = new Map<string, { name: string; qty: number; value: number; count: number; lastDate: string; lastPrice: number }>();
  for (const it of items) {
    const op = opById.get(it.operation_id);
    if (!op || op.status !== "active") continue;
    const sign = op.type === "purchase_return" ? -1 : 1;
    const p = products.get(it.product_id) ?? { name: it.products?.name ?? "—", qty: 0, value: 0, count: 0, lastDate: "", lastPrice: 0 };
    p.qty += sign * Number(it.quantity || 0); p.value += sign * Number(it.total_price || 0);
    if (op.type === "purchase") {
      p.count += 1;
      if (op.occurred_at > p.lastDate) { p.lastDate = op.occurred_at; p.lastPrice = Number(it.unit_price || 0); }
    }
    products.set(it.product_id, p);
  }

  const OpTable = ({ rows }: { rows: Op[] }) => rows.length === 0 ? (
    <p className="py-8 text-center text-sm text-muted-foreground">لا توجد حركات</p>
  ) : (
    <Table>
      <TableHeader><TableRow>
        <TableHead>التاريخ</TableHead><TableHead>النوع</TableHead><TableHead>القيمة</TableHead>
        <TableHead>المدفوع</TableHead><TableHead>المتبقي</TableHead><TableHead>الحالة</TableHead><TableHead>رقم</TableHead>
      </TableRow></TableHeader>
      <TableBody>{rows.map((o) => (
        <TableRow key={o.id} className={o.status !== "active" ? "opacity-50" : ""}>
          <TableCell>{fmtDate(o.occurred_at)}</TableCell><TableCell>{TYPE_LABELS[o.type] ?? o.type}</TableCell>
          <TableCell>{fmtEGP(o.total_amount)}</TableCell><TableCell>{fmtEGP(o.paid_amount)}</TableCell>
          <TableCell>{fmtEGP(o.remaining_amount)}</TableCell>
          <TableCell>{o.status === "active" ? "سارية" : o.status === "cancelled" ? "ملغاة" : "عكسية"}</TableCell>
          <TableCell dir="ltr" className="text-xs text-muted-foreground">#{o.operation_no}</TableCell>
        </TableRow>))}
      </TableBody>
    </Table>
  );

  // المستحقات: فواتير شراء سارية لم تُسدد بالكامل (من remaining_amount الموجود — لا حساب جديد)
  const dues = active.filter((o) => o.type === "purchase" && Number(o.remaining_amount || 0) > 0)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const duesTotal = dues.reduce((s, o) => s + Number(o.remaining_amount || 0), 0);

  // تقارير المورد الشهرية — تجميع لقيم العمليات السارية الموجودة فقط
  const monthly = new Map<string, { purchases: number; returns: number; payments: number; count: number }>();
  for (const o of active) {
    if (!["purchase", "purchase_return", "supplier_payment"].includes(o.type)) continue;
    const m = o.occurred_at.slice(0, 7);
    const r = monthly.get(m) ?? { purchases: 0, returns: 0, payments: 0, count: 0 };
    if (o.type === "purchase") { r.purchases += Number(o.total_amount || 0); r.payments += Number(o.paid_amount || 0); r.count += 1; }
    if (o.type === "purchase_return") r.returns += Number(o.total_amount || 0);
    if (o.type === "supplier_payment") r.payments += Number(o.total_amount || 0);
    monthly.set(m, r);
  }
  const months = [...monthly.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  const purchaseCount = active.filter((o) => o.type === "purchase").length;
  const avgInvoice = purchaseCount ? sum("purchase") / purchaseCount : 0;
  const topProducts = [...products.values()].sort((a, b) => b.value - a.value).slice(0, 5);

  const stats = [
    ["المشتريات", sum("purchase")],
    ["مرتجع الشراء", sum("purchase_return")],
    ["المدفوعات", sum("supplier_payment") + sum("purchase", "paid_amount")],
    [payable >= 0 ? "المستحق للمورد" : "رصيد لنا عند المورد", Math.abs(payable)],
  ] as const;

  return (
    <div className="space-y-6">
      <Link to="/suppliers" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowRight className="h-4 w-4" /> الموردون
      </Link>
      <Card>
        <CardHeader><CardTitle>{ben.name}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-4">
          <div><span className="text-muted-foreground">ID: </span><span dir="ltr">{ben.id}</span></div>
          <div><span className="text-muted-foreground">التليفون: </span><span dir="ltr">{ben.phone ?? "—"}</span></div>
          <div><span className="text-muted-foreground">الحالة: </span>{ben.is_active ? "فعّال" : "موقوف"}</div>
          <div><span className="text-muted-foreground">ملاحظات: </span>{ben.notes ?? "—"}</div>
        </CardContent>
      </Card>
      <div className="grid gap-3 sm:grid-cols-4">
        {stats.map(([l, v]) => (
          <Card key={l}><CardContent className="p-4"><div className="text-xs text-muted-foreground">{l}</div><div className="text-lg font-bold">{fmtEGP(v)}</div></CardContent></Card>
        ))}
      </div>
      <Tabs defaultValue="ops">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="ops">العمليات</TabsTrigger>
          <TabsTrigger value="purchases">المشتريات</TabsTrigger>
          <TabsTrigger value="returns">المرتجعات</TabsTrigger>
          <TabsTrigger value="payments">المدفوعات</TabsTrigger>
          <TabsTrigger value="dues">المستحقات ({dues.length})</TabsTrigger>
          <TabsTrigger value="products">المنتجات</TabsTrigger>
          <TabsTrigger value="ledger">كشف الحساب</TabsTrigger>
          <TabsTrigger value="reports">التقارير</TabsTrigger>
        </TabsList>
        <Card className="mt-3"><CardContent className="p-0">
          <TabsContent value="ops" className="m-0"><OpTable rows={ops} /></TabsContent>
          <TabsContent value="purchases" className="m-0"><OpTable rows={ops.filter((o) => o.type === "purchase")} /></TabsContent>
          <TabsContent value="returns" className="m-0"><OpTable rows={ops.filter((o) => o.type === "purchase_return")} /></TabsContent>
          <TabsContent value="payments" className="m-0"><OpTable rows={ops.filter((o) => o.type === "supplier_payment")} /></TabsContent>
          <TabsContent value="dues" className="m-0">
            {dues.length > 0 && (
              <div className="border-b p-3 text-sm">إجمالي المتبقي على فواتير الشراء: <span className="font-bold">{fmtEGP(duesTotal)}</span></div>
            )}
            <OpTable rows={dues} />
          </TabsContent>
          <TabsContent value="products" className="m-0">
            {products.size === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">لا توجد منتجات</p> : (
              <Table><TableHeader><TableRow><TableHead>المنتج</TableHead><TableHead>صافي الكمية</TableHead><TableHead>صافي القيمة</TableHead><TableHead>عدد مرات الشراء</TableHead><TableHead>آخر شراء</TableHead><TableHead>آخر سعر</TableHead></TableRow></TableHeader>
                <TableBody>{[...products.entries()].map(([id, p]) => (
                  <TableRow key={id}><TableCell>{p.name}</TableCell><TableCell>{p.qty}</TableCell><TableCell>{fmtEGP(p.value)}</TableCell><TableCell>{p.count}</TableCell><TableCell>{p.lastDate ? fmtDate(p.lastDate) : "—"}</TableCell><TableCell>{p.lastDate ? fmtEGP(p.lastPrice) : "—"}</TableCell></TableRow>
                ))}</TableBody></Table>)}
          </TabsContent>
          <TabsContent value="reports" className="m-0 space-y-4 p-3">
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div><span className="text-muted-foreground">عدد فواتير الشراء: </span><b>{purchaseCount}</b></div>
              <div><span className="text-muted-foreground">متوسط الفاتورة: </span><b>{fmtEGP(avgInvoice)}</b></div>
              <div><span className="text-muted-foreground">نسبة المرتجع: </span><b>{sum("purchase") ? ((sum("purchase_return") / sum("purchase")) * 100).toFixed(1) : "0"}%</b></div>
            </div>
            <div>
              <div className="mb-2 text-sm font-medium">الحركة الشهرية</div>
              {months.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">لا توجد بيانات</p> : (
                <Table><TableHeader><TableRow><TableHead>الشهر</TableHead><TableHead>فواتير</TableHead><TableHead>المشتريات</TableHead><TableHead>المرتجع</TableHead><TableHead>المدفوع</TableHead></TableRow></TableHeader>
                  <TableBody>{months.map(([m, r]) => (
                    <TableRow key={m}><TableCell dir="ltr">{m}</TableCell><TableCell>{r.count}</TableCell><TableCell>{fmtEGP(r.purchases)}</TableCell><TableCell>{fmtEGP(r.returns)}</TableCell><TableCell>{fmtEGP(r.payments)}</TableCell></TableRow>
                  ))}</TableBody></Table>)}
            </div>
            <div>
              <div className="mb-2 text-sm font-medium">أعلى 5 منتجات بالقيمة</div>
              {topProducts.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">لا توجد بيانات</p> : (
                <Table><TableHeader><TableRow><TableHead>المنتج</TableHead><TableHead>صافي الكمية</TableHead><TableHead>صافي القيمة</TableHead></TableRow></TableHeader>
                  <TableBody>{topProducts.map((p) => (
                    <TableRow key={p.name}><TableCell>{p.name}</TableCell><TableCell>{p.qty}</TableCell><TableCell>{fmtEGP(p.value)}</TableCell></TableRow>
                  ))}</TableBody></Table>)}
            </div>
          </TabsContent>
          <TabsContent value="ledger" className="m-0">
            {ledger.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">لا توجد قيود</p> : (
              <Table><TableHeader><TableRow><TableHead>التاريخ</TableHead><TableHead>البيان</TableHead><TableHead>الحركة</TableHead><TableHead>الرصيد</TableHead></TableRow></TableHeader>
                <TableBody>{ledger.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>{fmtDate(e.occurred_at)}</TableCell>
                    <TableCell>{e.op ? TYPE_LABELS[e.op.type] ?? e.op.type : "—"}</TableCell>
                    <TableCell className={Number(e.amount_delta) >= 0 ? "text-destructive" : "text-chart-2"}>{fmtEGP(Number(e.amount_delta))}</TableCell>
                    <TableCell>{fmtEGP(e.running)}</TableCell>
                  </TableRow>))}
                </TableBody></Table>)}
          </TabsContent>
        </CardContent></Card>
      </Tabs>
    </div>
  );
}
