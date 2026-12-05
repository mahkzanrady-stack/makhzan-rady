import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  LoaderCircle,
  RefreshCw,
  Shield,
  Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import {
  beginModratorConnectionFn,
  createModratorOAuthClientFn,
  disconnectModratorConnectionFn,
  getMyModratorConnectionFn,
  refreshModratorConnectionFn,
  rotateOAuthEncryptionKeysFn,
} from "@/lib/oauth/oauth.functions";

type Connection = Awaited<ReturnType<typeof getMyModratorConnectionFn>>;
type OneTimeCredentials = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
};

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const [connection, setConnection] = useState<Connection>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<OneTimeCredentials | null>(null);
  const [rotationSummary, setRotationSummary] = useState<{
    scanned: number;
    rotated: number;
    skipped: number;
    activeVersion: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);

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
        "تعذر بدء الربط. تأكد من ضبط نطاق Dafter ونقاط Modrator وبيانات العميل في أسرار الخادم.",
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

  async function createClient() {
    if (
      !window.confirm(
        "سيتم إنشاء سر عميل جديد لـ Modrator، وسيظهر مرة واحدة فقط. خزّنه في إعدادات Modrator السرية مباشرة.",
      )
    )
      return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await createModratorOAuthClientFn();
      setCredentials(result);
    } catch {
      setMessage(
        "تعذر إنشاء العميل. تحقق من صلاحية المدير وإعداد MODRATOR_DAFTER_REDIRECT_URI على الخادم.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyCredentials() {
    if (!credentials) return;
    await navigator.clipboard.writeText(
      `Client ID: ${credentials.clientId}\nClient Secret: ${credentials.clientSecret}\nRedirect URI: ${credentials.redirectUri}\nScope: ${credentials.scopes.join(" ")}`,
    );
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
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

      {isAdmin && (
        <Card className="border-amber-500/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" /> إعداد Dafter كمزود OAuth
            </CardTitle>
            <CardDescription>
              أنشئ بيانات اعتماد Modrator التي يسجلها لدى Dafter. السر لا يُحفظ إلا كتجزئة ولا يمكن
              عرضه مرة أخرى.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              لا تنشئ بيانات جديدة إذا سبق تسليم بيانات اعتماد فعالة إلى Modrator. اضبط callback
              المسجل لديهم في MODRATOR_DAFTER_REDIRECT_URI قبل الإنشاء.
            </p>
            <Button variant="outline" disabled={busy} onClick={() => void createClient()}>
              إنشاء بيانات اعتماد لمرة واحدة
            </Button>
            <div className="border-t pt-4">
              <p className="mb-2 text-sm text-muted-foreground">
                بعد إضافة مفتاح إصدار جديد إلى أسرار الخادم وتغيير الإصدار النشط، أعد تشفير بيانات
                الاتصال القديمة هنا.
              </p>
              <Button variant="outline" disabled={busy} onClick={() => void rotateKeys()}>
                تدوير مفتاح تشفير الرموز
              </Button>
              {rotationSummary && (
                <p role="status" className="mt-2 text-xs text-muted-foreground">
                  الإصدار النشط {rotationSummary.activeVersion}: فُحص {rotationSummary.scanned}،
                  أُعيد تشفير {rotationSummary.rotated}، تخطّي {rotationSummary.skipped}.
                </p>
              )}
            </div>
            {credentials && (
              <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
                <p className="text-sm font-semibold">
                  انسخ السر الآن وسلّمه عبر قناة آمنة؛ لن يظهر مجدداً بعد مغادرة الصفحة.
                </p>
                <dl className="grid gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Client ID</dt>
                    <dd dir="ltr" className="break-all font-mono">
                      {credentials.clientId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Client Secret</dt>
                    <dd dir="ltr" className="break-all font-mono">
                      {credentials.clientSecret}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Redirect URI المسجل</dt>
                    <dd dir="ltr" className="break-all font-mono">
                      {credentials.redirectUri}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Scope</dt>
                    <dd dir="ltr" className="font-mono">
                      {credentials.scopes.join(" ")}
                    </dd>
                  </div>
                </dl>
                <Button variant="outline" onClick={() => void copyCredentials()}>
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? "تم النسخ" : "نسخ بيانات الاعتماد"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
