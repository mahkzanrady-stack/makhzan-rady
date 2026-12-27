import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RefreshCw, AlertCircle, ArrowDownUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  getIntegrationSyncFn,
  getPartnerIntegrationsSyncFn,
  retryIntegrationOutboxFn,
  retryModratorOutboxFn,
} from "@/lib/integrations/sync.functions";
import { INTEGRATION_SOURCES } from "@/lib/integrations/modrator-order-contract";

const states: Record<string, string> = {
  pending: "معلق",
  processing: "جارٍ الإرسال",
  delivered: "نجحت",
  failed: "فشلت",
  dead_letter: "معزولة",
  ignored: "لم يُطبّق",
};
const events: Record<string, string> = {
  "order.created": "إنشاء طلب",
  "order.updated": "تعديل طلب",
  "order.cancelled": "إلغاء طلب",
  "order.status_changed": "حالة طلب",
  "order.operating_cost_updated": "تكلفة تشغيل طلب",
  "inventory.remaining_warehouse": "رصيد مخزن متبقٍ",
  "inventory.remaining_agent_custody": "رصيد عهدة مندوب",
  "governorate.upsert": "محافظة",
  "delivery_zone.upsert": "منطقة",
};
const entities: Record<keyof typeof INTEGRATION_SOURCES, string> = {
  products: "المنتجات",
  shippingRates: "أسعار الشحن",
  agents: "المناديب",
  finance: "الحسابات المالية",
  advertisingCosts: "تكلفة الإعلانات",
  expenses: "المصروفات",
};
function date(value: string | null) {
  return value ? new Date(value).toLocaleString("ar-EG") : "لا توجد عملية بعد";
}
function olderThanTwoMinutes(value: string | null) {
  return Boolean(value && Date.now() - new Date(value).getTime() > 120_000);
}

export function IntegrationSync() {
  const fetchSync = useServerFn(getIntegrationSyncFn);
  const retryOutbox = useServerFn(retryModratorOutboxFn);
  const fetchPartnerSync = useServerFn(getPartnerIntegrationsSyncFn);
  const retryPartnerOutbox = useServerFn(retryIntegrationOutboxFn);
  const query = useQuery({
    queryKey: ["integration-sync"],
    queryFn: () => fetchSync(),
    refetchInterval: 30_000,
  });
  const partnerQuery = useQuery({
    queryKey: ["partner-integrations-sync"],
    queryFn: () => fetchPartnerSync(),
    refetchInterval: 30_000,
  });
  const [filter, setFilter] = useState("all");
  const [retrying, setRetrying] = useState(false);
  const [retrySummary, setRetrySummary] = useState<string | null>(null);
  const [partnerRetrying, setPartnerRetrying] = useState<string | null>(null);
  const [partnerRetrySummary, setPartnerRetrySummary] = useState<string | null>(null);
  const data = query.data;
  const partnerData = partnerQuery.data;
  const entries =
    data?.entries.filter(
      (r) =>
        filter === "all" || (filter === "failed" ? r.status === "failed" : r.direction === filter),
    ) ?? [];
  const needsRetry = Boolean(
    data &&
    (data.counts.failed > 0 ||
      data.counts.deadLetter > 0 ||
      (data.counts.pending > 0 && olderThanTwoMinutes(data.oldestPendingAt)) ||
      (data.counts.processing > 0 && olderThanTwoMinutes(data.oldestProcessingAt))),
  );
  async function retry() {
    setRetrying(true);
    setRetrySummary(null);
    try {
      const result = await retryOutbox();
      setRetrySummary(
        `أُعيد: ${result.reset} · أُرسل: ${result.delivered} · بقي/فشل: ${result.failed} · عُزل: ${result.deadLetter}`,
      );
      await query.refetch();
    } catch {
      setRetrySummary("تعذر إعادة إرسال المعلّق الآن.");
    } finally {
      setRetrying(false);
    }
  }
  async function retryPartner(appSlug: string) {
    setPartnerRetrying(appSlug);
    setPartnerRetrySummary(null);
    try {
      const result = await retryPartnerOutbox({ data: { appSlug } });
      setPartnerRetrySummary(
        `أُعيد (${appSlug}): ${result.reset} · أُرسل: ${result.delivered} · بقي/فشل: ${result.failed} · عُزل: ${result.deadLetter}`,
      );
      await partnerQuery.refetch();
    } catch {
      setPartnerRetrySummary("تعذر إعادة إرسال أحداث التطبيق الآن.");
    } finally {
      setPartnerRetrying(null);
    }
  }
  return (
    <section aria-labelledby="sync-title" className="space-y-5 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="sync-title" className="flex items-center gap-2 text-xl font-bold">
          <ArrowDownUp className="size-5 text-primary" />
          المزامنة والأخطاء
        </h2>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw className={`size-4 ${query.isFetching ? "animate-spin" : ""}`} />
          تحديث السجل
        </Button>
      </div>
      {query.isError ? (
        <p role="alert" className="flex items-center gap-2 text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          تعذر تحميل سجل المزامنة. أعد المحاولة.
        </p>
      ) : !data ? (
        <p role="status" className="text-muted-foreground">
          جارٍ تحميل سجل المزامنة…
        </p>
      ) : (
        <>
          <p className="text-sm">
            الربط الوارد:{" "}
            {data.installations.some((r) => r.status === "active") ? "نشط" : "لا يوجد تفويض نشط"}
          </p>
          {needsRetry && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"
            >
              <p className="text-sm text-muted-foreground">
                توجد أحداث فاشلة أو معلقة منذ أكثر من دقيقتين.
              </p>
              <Button variant="outline" disabled={retrying} onClick={() => void retry()}>
                {retrying ? "جارٍ إعادة الإرسال…" : "إعادة إرسال المعلّق الآن"}
              </Button>
            </div>
          )}
          {retrySummary && (
            <p role="status" className="text-sm text-muted-foreground">
              {retrySummary}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3">
            {[
              ["إرسال ناجح", data.counts.delivered],
              ["استقبال ناجح", data.counts.received],
              ["إرسال فاشل", data.counts.failed],
              ["استقبال فاشل", data.counts.inboundFailed],
              ["معلق", data.counts.pending],
              ["جارٍ الإرسال", data.counts.processing],
              ["معزولة", data.counts.deadLetter],
            ].map(([label, count]) => (
              <div key={label} className="border-b border-border pb-3">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-2xl font-bold tabular-nums">{count}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>آخر إرسال ناجح: {date(data.lastSent)}</p>
            <p>آخر استقبال: {date(data.lastReceived)}</p>
          </div>
          <div className="flex items-center gap-3">
            <label htmlFor="sync-filter" className="text-sm">
              العمليات
            </label>
            <select
              id="sync-filter"
              className="min-w-0 rounded-md border border-input bg-background p-2 text-sm"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">كل العمليات</option>
              <option value="failed">الأخطاء</option>
              <option value="inbound">الواردة</option>
              <option value="outbound">الصادرة</option>
            </select>
          </div>
          <div className="divide-y divide-border">
            {!entries.length ? (
              <p className="py-5 text-sm text-muted-foreground">لا توجد عمليات مطابقة.</p>
            ) : (
              entries.map((r) => (
                <article key={r.id} className="space-y-2 py-4 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-semibold">
                      {events[r.event] ?? "عملية نقل"} ·{" "}
                      {r.direction === "inbound" ? "واردة" : "صادرة"}
                    </h3>
                    <span
                      className={
                        r.status === "failed" || r.status === "dead_letter"
                          ? "text-destructive"
                          : "text-primary"
                      }
                    >
                      {states[r.status] ?? "غير معروفة"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {date(r.date)}
                    {r.attempts !== null ? ` · المحاولات: ${r.attempts}` : ""}
                  </p>
                  {r.error && (
                    <p className="text-destructive">
                      {r.error === "delivery_failed"
                        ? "تعذر تأكيد الاستلام لدى Modrator؛ ستُعاد المحاولة عند تشغيل الإرسال."
                        : "تعذر حفظ الطلب الوارد؛ يلزم إعادة إرساله من Modrator."}
                    </p>
                  )}
                  {r.reason && (
                    <p className="text-muted-foreground">
                      {r.reason === "stale_version"
                        ? "تحديث قديم أو مساوٍ للتحديث المحفوظ؛ لم تتغير بيانات الطلب."
                        : "لم يُطبّق التعديل لأن حالة الطلب لا تسمح به."}
                    </p>
                  )}
                  {r.status === "failed" && r.retryAt && (
                    <p className="text-xs text-muted-foreground">
                      متاح لإعادة المحاولة بعد: {date(r.retryAt)}
                    </p>
                  )}
                </article>
              ))
            )}
          </div>
        </>
      )}
      <div className="border-t border-border pt-4">
        <h3 className="mb-3 font-semibold">تطبيقات شريكة أخرى</h3>
        {partnerQuery.isError ? (
          <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            تعذر تحميل حالة التطبيقات الشريكة. أعد المحاولة.
          </p>
        ) : !partnerData ? (
          <p role="status" className="text-sm text-muted-foreground">
            جارٍ تحميل التطبيقات الشريكة…
          </p>
        ) : partnerData.installations.length === 0 ? (
          <p className="text-sm text-muted-foreground">لا توجد تطبيقات شريكة مرتبطة بهذا الحساب.</p>
        ) : (
          <>
            {partnerRetrySummary && (
              <p role="status" className="mb-3 text-sm text-muted-foreground">
                {partnerRetrySummary}
              </p>
            )}
            <div className="divide-y divide-border">
              {partnerData.installations.map((inst) => {
                const counts = partnerData.countsByApp[inst.app_slug] ?? {
                  pending: 0,
                  processing: 0,
                  delivered: 0,
                  failed: 0,
                  deadLetter: 0,
                };
                const hasRetryable = counts.failed > 0 || counts.deadLetter > 0;
                return (
                  <article key={inst.installation_id} className="space-y-2 py-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold">
                        {inst.app_name ?? inst.app_slug}{" "}
                        <span dir="ltr" className="text-xs text-muted-foreground">
                          ({inst.app_slug})
                        </span>
                      </h4>
                      <span className="text-xs text-muted-foreground">
                        {inst.environment === "trial" ? "بيئة تجريبية (trial)" : "مباشرة (live)"} ·{" "}
                        {inst.status === "active" ? "نشط" : "غير نشط"}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      معلق: {counts.pending} · جارٍ الإرسال: {counts.processing} · ناجح:{" "}
                      {counts.delivered} · فاشل: {counts.failed} · معزولة: {counts.deadLetter}
                    </p>
                    {hasRetryable && (
                      <Button
                        variant="outline"
                        disabled={partnerRetrying === inst.app_slug}
                        onClick={() => void retryPartner(inst.app_slug)}
                      >
                        {partnerRetrying === inst.app_slug
                          ? "جارٍ إعادة الإرسال…"
                          : "إعادة إرسال المعلّق الآن"}
                      </Button>
                    )}
                  </article>
                );
              })}
            </div>
            {partnerData.entries.length > 0 && (
              <div className="mt-2 divide-y divide-border">
                {partnerData.entries.map(
                  (r: (typeof partnerData.entries)[number]) => (
                  <article key={r.id} className="space-y-1 py-3 text-sm">
                    <div className="flex flex-wrap justify-between gap-2">
                      <h5 className="font-semibold">
                        {events[r.event] ?? "عملية نقل"}{" "}
                        <span dir="ltr" className="text-xs text-muted-foreground">
                          ({r.app_slug})
                        </span>
                      </h5>
                      <span
                        className={
                          r.status === "failed" || r.status === "dead_letter"
                            ? "text-destructive"
                            : "text-primary"
                        }
                      >
                        {states[r.status] ?? "غير معروفة"}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {date(r.date)}
                      {r.attempts !== null ? ` · المحاولات: ${r.attempts}` : ""}
                    </p>
                  </article>
                  ),
                )}
              </div>
            )}
          </>
        )}
      </div>
      <div className="border-t border-border pt-4">
        <h3 className="mb-3 font-semibold">مصادر البيانات المعتمدة</h3>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {Object.entries(INTEGRATION_SOURCES).map(([key, source]) => (
            <div key={key} className="flex justify-between gap-3">
              <dt>{entities[key as keyof typeof entities]}</dt>
              <dd className="text-muted-foreground">{source}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
