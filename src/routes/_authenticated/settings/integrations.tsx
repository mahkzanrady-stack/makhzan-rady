import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, Link2, LoaderCircle, RefreshCw, Shield, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import {
  beginModratorConnectionFn,
  disconnectModratorConnectionFn,
  getMyModratorConnectionFn,
  refreshModratorConnectionFn,
  rotateOAuthEncryptionKeysFn,
} from "@/lib/oauth/oauth.functions";

import { IntegrationSync } from "@/components/integration-sync";

type Connection = Awaited<ReturnType<typeof getMyModratorConnectionFn>>;

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  head: () => ({ meta: [
    { title: "المزامنة والتطبيقات المرتبطة | دفتر" },
    { name: "description", content: "متابعة ربط Modrator وإرسال واستقبال الطلبات وسجل المزامنة والأخطاء في دفتر." },
    { property: "og:title", content: "المزامنة والتطبيقات المرتبطة | دفتر" },
    { property: "og:description", content: "متابعة عمليات نقل البيانات وأخطاء المزامنة ومصادر البيانات المعتمدة." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const [connection, setConnection] = useState<Connection>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [rotationSummary, setRotationSummary] = useState<{
    scanned: number;
    rotated: number;
    skipped: number;
    activeVersion: number;
  } | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [current, adminResult] = await Promise.all([
        getMyModratorConnectionFn(),
        supabase.rpc("is_admin"),
      ]);
      setConnection(current);
      setIsAdmin(!adminResult.error && adminResult.data === true);
    } catch {
      setMessage("تعذر تحميل حالة التطبيقات المرتبطة.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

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
      setMessage("تم إلغاء الربط وإبطال الرموز.");
    } catch {
      setMessage("لم يكتمل الإلغاء لدى Modrator؛ احتُفظ بالرموز المشفرة لتتمكن من إعادة المحاولة.");
    } finally {
      setBusy(false);
    }
  }

  async function rotateKeys() {
    if (
      !window.confirm(
        "تأكد من إضافة مفتاح OAUTH_ENCRYPTION_KEY_Vn للخادم وتعيين رقم الإصدار النشط قبل المتابعة. ستُعاد كتابة السجلات القديمة المشفرة فقط.",
      )
    )
      return;
    setBusy(true);
    setMessage(null);
    try {
      setRotationSummary(await rotateOAuthEncryptionKeysFn());
    } catch {
      setMessage(
        "فشل تدوير مفاتيح OAuth. تحقق من توفر المفتاح النشط ومفاتيح الإصدارات القديمة على الخادم.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div dir="rtl" className="mx-auto w-full max-w-4xl space-y-6 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold">التطبيقات المرتبطة</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          إدارة اتصال Dafter بـ Modrator والتحكم في صلاحيات مشاركة الملف الشخصي.
        </p>
      </header>

      {message && (
        <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
          {message}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Link2 className="h-5 w-5 text-primary" /> Modrator
          </CardTitle>
          <CardDescription>
            اتصال OAuth 2.0 باستخدام Authorization Code وPKCE S256. لا تُعرض الرموز في المتصفح أو
            تُخزّن كنص صريح.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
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
          )}
        </CardContent>
      </Card>

      <IntegrationSync />

      {isAdmin && (
        <Card className="border-amber-500/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" /> إدارة تشفير اتصال Modrator
            </CardTitle>
            <CardDescription>
              إعادة تشفير بيانات الاتصال القديمة بعد إعداد إصدار جديد من مفتاح OAuth على الخادم.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              بعد إضافة مفتاح إصدار جديد إلى أسرار الخادم وتغيير الإصدار النشط، أعد تشفير بيانات
              الاتصال القديمة هنا.
            </p>
            <Button variant="outline" disabled={busy} onClick={() => void rotateKeys()}>
              تدوير مفتاح تشفير الرموز
            </Button>
            {rotationSummary && (
              <p role="status" className="text-xs text-muted-foreground">
                الإصدار النشط {rotationSummary.activeVersion}: فُحص {rotationSummary.scanned}، أُعيد
                تشفير {rotationSummary.rotated}، تخطّي {rotationSummary.skipped}.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
