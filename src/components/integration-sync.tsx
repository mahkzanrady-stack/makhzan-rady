import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RefreshCw, AlertCircle, ArrowDownUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getIntegrationSyncFn } from "@/lib/integrations/sync.functions";
import { INTEGRATION_SOURCES } from "@/lib/integrations/modrator-order-contract";

const states: Record<string,string> = { pending: "معلق", processing: "جارٍ الإرسال", delivered: "نجحت", failed: "فشلت", ignored: "لم يُطبّق" };
const events: Record<string,string> = { "order.created": "إنشاء طلب", "order.updated": "تعديل طلب", "order.cancelled": "إلغاء طلب", "order.status_changed": "حالة طلب", "governorate.upsert": "محافظة", "delivery_zone.upsert": "منطقة" };
const entities: Record<keyof typeof INTEGRATION_SOURCES,string> = { products: "المنتجات", shippingRates: "أسعار الشحن", agents: "المناديب", finance: "الحسابات المالية", advertisingCosts: "تكلفة الإعلانات", expenses: "المصروفات" };
function date(value: string | null) { return value ? new Date(value).toLocaleString("ar-EG") : "لا توجد عملية بعد"; }
export function IntegrationSync() {
  const fetchSync = useServerFn(getIntegrationSyncFn);
  const query = useQuery({ queryKey: ["integration-sync"], queryFn: () => fetchSync(), refetchInterval: 30_000 });
  const [filter,setFilter] = useState("all");
  const data = query.data;
  const entries = data?.entries.filter((r) => filter === "all" || (filter === "failed" ? r.status === "failed" : r.direction === filter)) ?? [];
  return <section aria-labelledby="sync-title" className="space-y-5 border-t border-border pt-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="sync-title" className="flex items-center gap-2 text-xl font-bold"><ArrowDownUp className="size-5 text-primary" />المزامنة والأخطاء</h2>
      <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw className={`size-4 ${query.isFetching ? "animate-spin" : ""}`} />تحديث السجل</Button>
    </div>
    {query.isError ? <p role="alert" className="flex items-center gap-2 text-destructive"><AlertCircle className="size-4 shrink-0" />تعذر تحميل سجل المزامنة. أعد المحاولة.</p> : !data ? <p role="status" className="text-muted-foreground">جارٍ تحميل سجل المزامنة…</p> : <>
      <p className="text-sm">الربط الوارد: {data.installations.some((r) => r.status === "active") ? "نشط" : "لا يوجد تفويض نشط"}</p>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3">
        {[["إرسال ناجح",data.counts.delivered],["استقبال ناجح",data.counts.received],["إرسال فاشل",data.counts.failed],["استقبال فاشل",data.counts.inboundFailed],["معلق",data.counts.pending],["جارٍ الإرسال",data.counts.processing]].map(([label,count]) => <div key={label} className="border-b border-border pb-3"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-1 text-2xl font-bold tabular-nums">{count}</dd></div>)}
      </dl>
      <div className="space-y-1 text-sm text-muted-foreground"><p>آخر إرسال ناجح: {date(data.lastSent)}</p><p>آخر استقبال: {date(data.lastReceived)}</p></div>
      <div className="flex items-center gap-3"><label htmlFor="sync-filter" className="text-sm">العمليات</label><select id="sync-filter" className="min-w-0 rounded-md border border-input bg-background p-2 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">كل العمليات</option><option value="failed">الأخطاء</option><option value="inbound">الواردة</option><option value="outbound">الصادرة</option></select></div>
      <div className="divide-y divide-border">
        {!entries.length ? <p className="py-5 text-sm text-muted-foreground">لا توجد عمليات مطابقة.</p> : entries.map((r) => <article key={r.id} className="space-y-2 py-4 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{events[r.event] ?? "عملية نقل"} · {r.direction === "inbound" ? "واردة" : "صادرة"}</h3><span className={r.status === "failed" ? "text-destructive" : "text-primary"}>{states[r.status] ?? "غير معروفة"}</span></div>
          <p className="text-xs text-muted-foreground">{date(r.date)}{r.attempts !== null ? ` · المحاولات: ${r.attempts}` : ""}</p>
          {r.error && <p className="text-destructive">{r.error === "delivery_failed" ? "تعذر تأكيد الاستلام لدى Modrator؛ ستُعاد المحاولة عند تشغيل الإرسال." : "تعذر حفظ الطلب الوارد؛ يلزم إعادة إرساله من Modrator."}</p>}
          {r.reason && <p className="text-muted-foreground">{r.reason === "stale_version" ? "تحديث قديم أو مساوٍ للتحديث المحفوظ؛ لم تتغير بيانات الطلب." : "لم يُطبّق التعديل لأن حالة الطلب لا تسمح به."}</p>}
          {r.status === "failed" && r.retryAt && <p className="text-xs text-muted-foreground">متاح لإعادة المحاولة بعد: {date(r.retryAt)}</p>}
        </article>)}
      </div>
    </>}
    <div className="border-t border-border pt-4"><h3 className="mb-3 font-semibold">مصادر البيانات المعتمدة</h3><dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">{Object.entries(INTEGRATION_SOURCES).map(([key,source]) => <div key={key} className="flex justify-between gap-3"><dt>{entities[key as keyof typeof entities]}</dt><dd className="text-muted-foreground">{source}</dd></div>)}</dl></div>
  </section>;
}
