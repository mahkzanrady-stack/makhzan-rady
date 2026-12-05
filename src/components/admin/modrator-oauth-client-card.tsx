import { useState } from "react";
import { Check, Copy, LoaderCircle, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createModratorOAuthClientFn } from "@/lib/oauth/oauth.functions";

type OneTimeCredentials = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
};

export function ModratorOAuthClientCard() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<OneTimeCredentials | null>(null);
  const [copied, setCopied] = useState(false);

  async function createClient() {
    if (
      !window.confirm(
        "سيتم إنشاء سر عميل جديد لـ Modrator، وسيظهر مرة واحدة فقط. خزّنه في إعدادات Modrator السرية مباشرة.",
      )
    )
      return;

    setBusy(true);
    setMessage(null);
    setCredentials(null);
    try {
      setCredentials(await createModratorOAuthClientFn());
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
    try {
      await navigator.clipboard.writeText(
        `Client ID: ${credentials.clientId}\nClient Secret: ${credentials.clientSecret}\nRedirect URI: ${credentials.redirectUri}\nScope: ${credentials.scopes.join(" ")}`,
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage("تعذر النسخ إلى الحافظة. انسخ البيانات يدوياً واحفظ السر في مكان آمن.");
    }
  }

  return (
    <Card className="border-amber-500/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Shield className="h-5 w-5" /> إنشاء بيانات عميل Modrator
        </CardTitle>
        <CardDescription>
          أنشئ Client ID وClient Secret لتسجيل Modrator لدى Dafter. يُحفظ السر كتجزئة فقط في قاعدة
          البيانات ويظهر لك مرة واحدة عند إنشائه.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          لا تنشئ بيانات جديدة إذا سبق تسليم بيانات اعتماد فعالة إلى Modrator. تأكد من إعداد عنوان
          callback المسجل لديهم في MODRATOR_DAFTER_REDIRECT_URI قبل المتابعة، واحفظ السر فور ظهوره
          في إعدادات Modrator السرية.
        </p>
        <Button variant="outline" disabled={busy} onClick={() => void createClient()}>
          {busy ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <Shield className="h-4 w-4" />
          )}
          {busy ? "جارٍ إنشاء بيانات الاعتماد…" : "إنشاء بيانات اعتماد لمرة واحدة"}
        </Button>

        {message && (
          <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
            {message}
          </p>
        )}

        {credentials && (
          <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
            <p className="text-sm font-semibold">
              انسخ السر الآن وسلّمه عبر قناة آمنة؛ لن يمكن استعادته بعد مغادرة هذه الصفحة.
            </p>
            <dl className="grid gap-3 text-sm">
              <Credential label="Client ID" value={credentials.clientId} />
              <Credential label="Client Secret" value={credentials.clientSecret} />
              <Credential label="Redirect URI المسجل" value={credentials.redirectUri} />
              <Credential label="Scope" value={credentials.scopes.join(" ")} />
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void copyCredentials()}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "تم النسخ" : "نسخ بيانات الاعتماد"}
              </Button>
              <Button variant="ghost" onClick={() => setCredentials(null)}>
                إخفاء السر
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Credential({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd dir="ltr" className="break-all text-left font-mono">
        {value}
      </dd>
    </div>
  );
}
