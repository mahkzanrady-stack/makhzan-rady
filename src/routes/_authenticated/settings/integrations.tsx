import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, ChevronDown, LoaderCircle, RefreshCw, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  beginExternalConnectionFn,
  disconnectExternalConnectionFn,
  getMyExternalConnectionFn,
  refreshExternalConnectionFn,
  type ExternalOAuthProvider,
} from "@/lib/oauth/oauth.functions";
import { getIntegrationHubStatusesFn } from "@/lib/integrations/hub.functions";
import { INTEGRATION_APPS_REGISTRY } from "@/lib/integrations/app-registry";

import { HubAdditionsCard } from "@/components/integrations/hub-additions-card";
import { HubOAuthClientCard } from "@/components/integrations/hub-oauth-client-card";
import { HubExtractionCard } from "@/components/integrations/hub-extraction-card";
import { HubOperationsLogCard } from "@/components/integrations/hub-operations-log-card";

type Connection = Awaited<
  ReturnType<typeof getMyExternalConnectionFn>
> | null;
type HubStatuses = Awaited<ReturnType<typeof getIntegrationHubStatusesFn>>;

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  head: () => ({
    meta: [
      { title: "ربط التطبيقات | دفتر" },
      {
        name: "description",
        content: "إدارة ربط التطبيقات واستخراج الروابط والرموز والإضافات وسجل العمليات في دفتر.",
      },
      { property: "og:title", content: "ربط التطبيقات | دفتر" },
      {
        property: "og:description",
        content: "إدارة ربط التطبيقات والاستخراج والإضافات وسجل العمليات.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const [selectedSlug, setSelectedSlug] = useState<string>(INTEGRATION_APPS_REGISTRY[0]!.slug);
  const [hubStatuses, setHubStatuses] = useState<HubStatuses | null>(null);
  const [hubLoading, setHubLoading] = useState(true);
  const [connection, setConnection] = useState<Connection>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mainCardOpen, setMainCardOpen] = useState(true);
  const [clientCardOpen, setClientCardOpen] = useState(false);

  const isExternalProvider = (slug: string): slug is ExternalOAuthProvider =>
    slug === "modrator" || slug === "kassebni";

  const reload = useCallback(async () => {
    if (!isExternalProvider(selectedSlug)) {
      setConnection(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const current = await getMyExternalConnectionFn({ data: { provider: selectedSlug } });
      setConnection(current);
    } catch {
      setMessage("تعذر تحميل حالة التطبيقات المرتبطة.");
    } finally {
      setLoading(false);
    }
  }, [selectedSlug]);

  const reloadHubStatuses = useCallback(async () => {
    setHubLoading(true);
    try {
      const statuses = await getIntegrationHubStatusesFn();
      setHubStatuses(statuses);
    } catch {
      setHubStatuses(null);
    } finally {
      setHubLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    void reloadHubStatuses();
  }, [reload, reloadHubStatuses]);

  async function connect() {
    if (!isExternalProvider(selectedApp.slug)) return;
    setBusy(true);
    setMessage(null);
    try {
      const authorizationUrl = await beginExternalConnectionFn({
        data: { provider: selectedApp.slug },
      });
      window.location.assign(authorizationUrl);
    } catch {
      setMessage(
        `تعذر بدء الربط. تحقق من أصل Dafter ونقاط ${selectedApp.name.split(" ")[0]} وبيانات العميل في إعدادات الخادم.`,
      );
      setBusy(false);
    }
  }

  async function refresh() {
    if (!isExternalProvider(selectedApp.slug)) return;
    setBusy(true);
    setMessage(null);
    try {
      await refreshExternalConnectionFn({ data: { provider: selectedApp.slug } });
      await reload();
      await reloadHubStatuses();
      setMessage(`تم تحديث اتصال ${selectedApp.name.split(" ")[0]}.`);
    } catch {
      setMessage("تعذر تحديث الاتصال. قد تحتاج إلى إعادة الربط إذا انتهت صلاحية التفويض.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!isExternalProvider(selectedApp.slug)) return;
    if (
      !window.confirm(
        `سيتم إبطال رموز ${selectedApp.name.split(" ")[0]} وحذفها من Dafter. هل تريد المتابعة؟`,
      )
    )
      return;
    setBusy(true);
    setMessage(null);
    try {
      await disconnectExternalConnectionFn({ data: { provider: selectedApp.slug } });
      await reload();
      await reloadHubStatuses();
      setMessage("تم إلغاء الربط وإبطال الرموز.");
    } catch {
      setMessage("لم يكتمل الإلغاء لدى التطبيق؛ احتُفظ بالرموز المشفرة لتتمكن من إعادة المحاولة.");
    } finally {
      setBusy(false);
    }
  }

  const selectedApp =
    INTEGRATION_APPS_REGISTRY.find((app) => app.slug === selectedSlug) ??
    INTEGRATION_APPS_REGISTRY[0]!;
  const selectedStatus = hubStatuses?.[selectedApp.slug];

  return (
    <div dir="rtl" className="mx-auto w-full max-w-3xl space-y-5 p-4 md:p-6">
      <header className="border-b border-border pb-3">
        <h1 className="text-xl font-bold text-secondary">ربط التطبيقات</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          إدارة ربط التطبيقات والاستخراج والإضافات وسجل العمليات.
        </p>
      </header>

      {message && (
        <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
          {message}
        </p>
      )}

      <div className="space-y-2">
        <label htmlFor="hub-app-select" className="text-sm font-semibold text-secondary">
          التطبيقات المرتبطة
        </label>
        <Select value={selectedSlug} onValueChange={setSelectedSlug}>
          <SelectTrigger id="hub-app-select" className="h-10 w-full rounded-md px-3 text-sm text-secondary">
            <SelectValue placeholder="اختر تطبيقًا" />
          </SelectTrigger>
          <SelectContent>
            {INTEGRATION_APPS_REGISTRY.map((app) => {
              const status = hubStatuses?.[app.slug];
              const stateLabel = hubLoading
                ? "جارٍ التحقق…"
                : status?.connected
                  ? "متصل"
                  : "غير متصل";
              return (
                <SelectItem key={app.slug} value={app.slug}>
                  {app.name} — {stateLabel}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <Collapsible open={mainCardOpen} onOpenChange={setMainCardOpen}>
          <CollapsibleTrigger asChild>
            <CardHeader className={mainCardOpen ? "cursor-pointer border-b px-4 py-3" : "cursor-pointer px-4 py-3"}>
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-base font-semibold text-secondary">{selectedApp.name}</CardTitle>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${mainCardOpen ? "rotate-180" : ""}`}
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="space-y-3 px-4 pb-4 pt-3">
              <p className="text-sm leading-relaxed text-muted-foreground">
                زر الربط متاح حتى لو لم يكن التطبيق مفعّلًا بعد. أكمل بيانات{" "}
                {selectedApp.name.split(" ")[0]} في بطاقة الإضافات ثم ابدأ الربط.
              </p>
              <p className="text-sm text-secondary">
                حالة الاتصال:{" "}
                <span className="font-semibold">
                  {hubLoading ? "جارٍ التحقق…" : selectedStatus?.connected ? "متصل" : "غير متصل"}
                </span>
                {selectedStatus?.updated_at && (
                  <span className="text-xs text-muted-foreground">
                    {" "}— آخر تحديث: {new Date(selectedStatus.updated_at).toLocaleString("ar")}
                  </span>
                )}
              </p>
              {selectedApp.role === "dual" && (
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-secondary">
                    المزوّد:{" "}
                    <span className="font-semibold">
                      {hubLoading
                        ? "جارٍ التحقق…"
                        : selectedStatus?.providerConnected
                          ? "متصل"
                          : "غير متصل"}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-secondary">
                    العميل:{" "}
                    <span className="font-semibold">
                      {hubLoading
                        ? "جارٍ التحقق…"
                        : selectedStatus?.clientConnected
                          ? "متصل"
                          : "غير متصل"}
                    </span>
                  </span>
                </div>
              )}

              {selectedApp.role === "dual" ? (
                loading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <LoaderCircle className="h-4 w-4 animate-spin" /> جارٍ التحميل…
                  </div>
                ) : connection?.status === "active" ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
                      <div>
                        <p className="font-semibold">
                          متصل
                          {connection.externalAccountName
                            ? ` باسم ${connection.externalAccountName}`
                            : ""}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          الصلاحيات: {connection.scopes.join(", ")}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          تاريخ الربط: {new Date(connection.connectedAt).toLocaleString("ar")}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                        <Check className="h-3.5 w-3.5" /> نشط
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" disabled={busy} onClick={() => void refresh()}>
                        <RefreshCw className="h-4 w-4" /> تحديث الاتصال
                      </Button>
                      <Button variant="destructive" disabled={busy} onClick={() => void disconnect()}>
                        <Unlink className="h-4 w-4" /> إلغاء الربط
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      لا يوجد اتصال نشط كعميل. عند الربط، سيُطلب نطاق الملف الشخصي فقط.
                    </p>
                    <Button disabled={busy} onClick={() => void connect()}>
                      ربط مع {selectedApp.name.split(" ")[0]}
                    </Button>
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {selectedStatus?.connected
                      ? "يوجد تثبيت نشط من هذا التطبيق لهذا الحساب."
                      : "ابدأ الربط من داخل التطبيق، أو أنشئ عميل OAuth في البطاقة التالية ثم أكمل الربط من التطبيق."}
                  </p>
                  <Button variant="outline" onClick={() => void reloadHubStatuses()} disabled={hubLoading}>
                    <RefreshCw className="h-4 w-4" /> تحديث الحالة
                  </Button>
                </div>
              )}
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      <HubOAuthClientCard appSlug={selectedApp.slug} />

      <HubExtractionCard appSlug={selectedApp.slug} />
      <HubAdditionsCard appSlug={selectedApp.slug} />
      <HubOperationsLogCard appSlug={selectedApp.slug} />

    </div>
  );
}
