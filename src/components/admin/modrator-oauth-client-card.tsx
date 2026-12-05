import { useState } from "react";
import { Check, Copy, LoaderCircle, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createModratorOAuthClientFn } from "@/lib/oauth/oauth.functions";

type OneTimeCredentials = {
  clientId: string;
  clientSecret: string;
};

type CredentialField = "clientId" | "clientSecret";

export function ModratorOAuthClientCard() {
  const [name, setName] = useState("");
  const [redirectUri, setRedirectUri] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<OneTimeCredentials | null>(null);
  const [copiedField, setCopiedField] = useState<CredentialField | null>(null);

  async function createClient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setCredentials(null);
    setCopiedField(null);
    try {
      const result = await createModratorOAuthClientFn({
        data: { name: name.trim(), redirectUri: redirectUri.trim() },
      });
      setCredentials({ clientId: result.clientId, clientSecret: result.clientSecret });
    } catch {
      setMessage(
        "تعذر إنشاء العميل. تحقق من صلاحية المدير، وأن رابط الرجوع HTTPS وعلى نطاق Modrator المسموح.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyCredential(field: CredentialField) {
    const value = credentials?.[field];
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setMessage("تعذر النسخ إلى الحافظة. يمكنك تحديد القيمة ونسخها يدوياً.");
    }
  }

  return (
    <Card className="border-amber-500/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Shield className="h-5 w-5" /> إنشاء بيانات عميل OAuth
        </CardTitle>
        <CardDescription>
          أدخل اسم العميل ورابط الرجوع المسجل لديه. سيُنشأ Client ID وClient Secret، ويُحفظ السر في
          قاعدة البيانات كتجزئة فقط ويظهر هنا مرة واحدة.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          لا تنشئ بيانات جديدة إذا سبق تسليم بيانات اعتماد فعالة لهذا العميل. يجب أن يكون رابط
          الرجوع آمناً (HTTPS) وعلى نطاق Modrator المسموح في إعدادات الخادم.
        </p>

        <form onSubmit={(event) => void createClient(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="oauth-client-name" className="text-sm font-medium">
              اسم العميل
            </label>
            <Input
              id="oauth-client-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="مثال: Modrator"
              autoComplete="off"
              maxLength={100}
              required
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="oauth-client-redirect-uri" className="text-sm font-medium">
              رابط الرجوع (Redirect URI)
            </label>
            <Input
              id="oauth-client-redirect-uri"
              type="url"
              dir="ltr"
              value={redirectUri}
              onChange={(event) => setRedirectUri(event.target.value)}
              placeholder="https://modrator.vercel.app/oauth/callback/dafter"
              autoComplete="url"
              maxLength={2048}
              required
            />
          </div>
          <Button type="submit" variant="outline" disabled={busy}>
            {busy ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Shield className="h-4 w-4" />
            )}
            {busy ? "جارٍ الإنشاء…" : "إنشاء"}
          </Button>
        </form>

        {message && (
          <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
            {message}
          </p>
        )}

        {credentials && (
          <div className="space-y-4 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
            <p className="text-sm font-semibold">
              انسخ Client Secret الآن واحفظه في مكان آمن؛ لن يمكن استعادته بعد إخفائه أو مغادرة
              الصفحة.
            </p>
            <CredentialOutput
              id="oauth-client-id"
              label="Client ID"
              value={credentials.clientId}
              copied={copiedField === "clientId"}
              onCopy={() => void copyCredential("clientId")}
            />
            <CredentialOutput
              id="oauth-client-secret"
              label="Client Secret"
              value={credentials.clientSecret}
              copied={copiedField === "clientSecret"}
              onCopy={() => void copyCredential("clientSecret")}
            />
            <Button type="button" variant="ghost" onClick={() => setCredentials(null)}>
              إخفاء بيانات الاعتماد
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CredentialOutput({
  id,
  label,
  value,
  copied,
  onCopy,
}: {
  id: string;
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="flex gap-2">
        <Input id={id} dir="ltr" value={value} readOnly className="min-w-0 font-mono" />
        <Button type="button" variant="outline" onClick={onCopy} aria-label={`نسخ ${label}`}>
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? "تم النسخ" : "نسخ"}
        </Button>
      </div>
    </div>
  );
}
