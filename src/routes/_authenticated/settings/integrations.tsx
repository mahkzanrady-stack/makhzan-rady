import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, ChevronDown, ExternalLink, Link2, LoaderCircle, RefreshCw, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Badge } from "@/components/ui/badge";
import {
  beginModratorConnectionFn,
  disconnectModratorConnectionFn,
  getMyModratorConnectionFn,
  refreshModratorConnectionFn,
} from "@/lib/oauth/oauth.functions";
import { getIntegrationHubStatusesFn } from "@/lib/integrations/hub.functions";
import { INTEGRATION_APPS_REGISTRY } from "@/lib/integrations/app-registry";

import { IntegrationSync } from "@/components/integration-sync";
import { PartyQuickAdd } from "@/components/party-quick-add";
import { HubAdditionsCard } from "@/components/integrations/hub-additions-card";
import { HubExtractionCard } from "@/components/integrations/hub-extraction-card";
import { HubOperationsLogCard } from "@/components/integrations/hub-operations-log-card";

type Connection = Awaited<ReturnType<typeof getMyModratorConnectionFn>>;
type HubStatuses = Awaited<ReturnType<typeof getIntegrationHubStatusesFn>>;

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  head: () => ({
    meta: [
      { title: "المزامنة والتطبيقات المرتبطة | دفتر" },
      {
        name: "description",
        content: "متابعة ربط Modrator وإرسال واستقبال الطلبات وسجل المزامنة والأخطاء في دفتر.",
      },
      { property: "og:title", content: "المزامنة والتطبيقات المرتبطة | دفتر" },
      {
        property: "og:description",
        content: "متابعة عمليات نقل البيانات وأخطاء المزامنة ومصادر البيانات المعتمدة.",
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
  const [createdPartyId, setCreatedPartyId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const current = await getMyModratorConnectionFn();
      setConnection(current);
    } catch {
      setMessage("تعذر تحميل حالة التطبيقات المرتبطة.");
    } finally {
      setLoading(false);
    }
  }, []);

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

  useEffect(() => {
    setCreatedPartyId(null);
  }, [selectedSlug]);

  async function connect() {
    setBusy(true);
    setMessage(null);
    try {
      const authorizationUrl = await beginModratorConnectionFn();
      window.location.assign(authorizationUrl);
    } catch {
      setMessage(
        "تعذر بدء الربط. تحقق من أصل Dafter ونقاط Modrator وبيانات العميل في إعدادات الخادم.",
      );
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setMessage(null);
    try {
      await refreshModratorConnectionFn();
      await reload();
      await reloadHubStatuses();
      setMessage("تم تحديث اتصال Modrator.");
    } catch {
      setMessage("تعذر تحديث الاتصال. قد تحتاج إلى إعادة الربط إذا انتهت صلاحية التفويض.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("سيتم إبطال رموز Modrator وحذفها من Dafter. هل تريد المتابعة؟")) return;
    setBusy(true);
    setMessage(null);
    try {
      await disconnectModratorConnectionFn();
      await reload();
      await reloadHubStatuses();
      setMessage("تم إلغاء الربط وإبطال الرموز.");
    } catch {
      setMessage("لم يكتمل الإلغاء لدى Modrator؛ احتُفظ بالرموز المشفرة لتتمكن من إعادة المحاولة.");
    } finally {
      setBusy(false);
    }
  }

  const selectedApp =
    INTEGRATION_APPS_REGISTRY.find((app) => app.slug === selectedSlug) ??
    INTEGRATION_APPS_REGISTRY[0]!;
  const selectedStatus = hubStatuses?.[selectedApp.slug];

  return (
    <div dir="rtl" className="mx-auto w-full max-w-4xl space-y-6 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold">التطبيقات المرتبطة</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          إدارة اتصال Dafter بالتطبيقات الخارجية والتحكم في صلاحيات مشاركة البيانات.
        </p>
      </header>

      {message && (
        <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
          {message}
        </p>
      )}

      <div className="space-y-2">
        <label htmlFor="hub-app-select" className="text-sm font-medium">
          التطبيقات المرتبطة
        </label>
        <Select value={selectedSlug} onValueChange={setSelectedSlug}>
          <SelectTrigger id="hub-app-select" className="w-full max-w-sm">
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
            <CardHeader className="cursor-pointer">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Link2 className="h-5 w-5 text-primary" /> {selectedApp.name}
                  </CardTitle>
                  <CardDescription>
                    {selectedApp.slug === "modrator"
                      ? "اتصال OAuth 2.0 باستخدام Authorization Code وPKCE S256. لا تُعرض الرموز في المتصفح أو تُخزّن كنص صريح."
                      : "ربط كسبني يتم من داخل تطبيق كسبني، وبعدها تظهر حالة التثبيت هنا مباشرة."}
                  </CardDescription>
                </div>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform ${mainCardOpen ? "rotate-180" : ""}`}
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={selectedStatus?.connected ? "secondary" : "outline"}>
                  {hubLoading
                    ? "جارٍ التحقق…"
                    : selectedStatus?.connected
                      ? "متصل"
                      : "غير متصل"}
                </Badge>
                {selectedStatus?.updated_at && (
                  <span className="text-xs text-muted-foreground">
                    آخر تحديث: {new Date(selectedStatus.updated_at).toLocaleString("ar")}
                  </span>
                )}
              </div>

              {selectedApp.slug === "modrator" ? (
                loading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <LoaderCircle className="h-4 w-4 animate-spin" /> جارٍ التحميل…
                  </div>
                ) : connection?.status === "active" ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 p-4">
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
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700">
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
                      لا يوجد اتصال نشط. عند الربط، سيُطلب نطاق الملف الشخصي فقط.
                    </p>
                    <Button disabled={busy} onClick={() => void connect()}>
                      <ExternalLink className="h-4 w-4" /> ربط حساب Modrator
                    </Button>
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {selectedStatus?.connected
                      ? "يوجد تثبيت نشط من كسبني لهذا الحساب."
                      : "ابدأ الربط من داخل تطبيق كسبني، أو أنشئ عميل OAuth في البطاقة التالية ثم أكمل الربط من كسبني."}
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

      <Card>
        <Collapsible open={clientCardOpen} onOpenChange={setClientCardOpen}>
          <CollapsibleTrigger asChild>
            <CardHeader className="cursor-pointer">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>إنشاء عميل للتطبيق</CardTitle>
                  <CardDescription>
                    أضف عميلًا أو جهة جديدة تُستخدم عند إعداد ربط هذا التطبيق.
                  </CardDescription>
                </div>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform ${clientCardOpen ? "rotate-180" : ""}`}
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2">
                <PartyQuickAdd
                  kinds={["customer", "other"]}
                  onCreated={(id) => setCreatedPartyId(id)}
                />
                <span className="text-sm text-muted-foreground">
                  إضافة عميل أو جهة جديدة
                </span>
              </div>
              {createdPartyId && (
                <p className="text-sm text-muted-foreground">
                  تم إنشاء السجل بنجاح. يمكنك متابعة إعدادات الربط من بطاقات الاستخراج والإضافات.
                </p>
              )}
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      <HubExtractionCard appSlug={selectedApp.slug} />
      <HubAdditionsCard appSlug={selectedApp.slug} />
      <HubOperationsLogCard appSlug={selectedApp.slug} />

      <IntegrationSync />
    </div>
  );
}
