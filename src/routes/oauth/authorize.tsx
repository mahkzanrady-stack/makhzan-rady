import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { ShieldCheck, LoaderCircle } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import {
  approveOAuthAuthorizationFn,
  denyOAuthAuthorizationFn,
  getOAuthAuthorizationInfoFn,
} from "@/lib/oauth/oauth.functions";

const searchSchema = z.object({
  client_id: z.string().optional(),
  redirect_uri: z.string().optional(),
  response_type: z.string().optional(),
  scope: z.string().optional(),
  installation_id: z.string().uuid().optional(),
  environment: z.enum(["live", "trial"]).optional(),
  state: z.string().optional(),
  code_challenge: z.string().optional(),
  code_challenge_method: z.string().optional(),
});

export const Route = createFileRoute("/oauth/authorize")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "تفويض اتصال التطبيقات | دفتر" },
      { name: "description", content: "مراجعة صلاحيات اتصال التطبيقات بحساب دفتر والموافقة عليها بأمان." },
      { property: "og:title", content: "تفويض اتصال التطبيقات | دفتر" },
      { property: "og:description", content: "مراجعة صلاحيات الربط بحساب دفتر." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  validateSearch: (search) => searchSchema.parse(search),
  component: OAuthAuthorizePage,
});

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  "user:profile": "قراءة معلومات الملف الشخصي الأساسية",
  "delivery_catalog:read": "قراءة المحافظات ومناطق التوصيل المرتبطة بهذا الحساب فقط",
  "orders:read": "قراءة الطلبات وحالتها وتكاليف التشغيل المرتبطة بهذا الحساب",
  "orders:write": "إنشاء وتحديث الطلبات وتكاليف التشغيل المرتبطة بهذا الحساب",
  "inventory:read": "قراءة أرصدة المخزون المتبقي للتجار المرتبطين بهذا الحساب",
  "inventory:write": "تسجيل حركات إضافة المخزون للتجار المرتبطين بهذا الحساب",
  "merchants:write": "مزامنة بيانات التجار وربطهم بالطلبات في هذا الحساب",
  "balances:write": "تحديث مرآة الأرصدة المالية للتجار (للقراءة فقط داخل دفتر)",
  "commissions:write": "تحديث مرآة العمولات (للقراءة فقط داخل دفتر)",
};

function OAuthAuthorizePage() {
  const search = Route.useSearch();
  const input = useMemo(
    () => ({
      client_id: search.client_id ?? "",
      redirect_uri: search.redirect_uri ?? "",
      response_type: (search.response_type ?? "") as "code",
      scope: search.scope,
      installation_id: search.installation_id,
      environment: search.environment,
      state: search.state ?? "",
      code_challenge: search.code_challenge ?? "",
      code_challenge_method: (search.code_challenge_method ?? "") as "S256",
    }),
    [search],
  );
  const [clientName, setClientName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        const next = `${window.location.pathname}${window.location.search}`;
        window.location.replace(`/auth?next=${encodeURIComponent(next)}`);
        return;
      }
      try {
        const details = await getOAuthAuthorizationInfoFn({ data: input });
        if (active) {
          setClientName(details.clientName);
          setScopes(details.scopes);
        }
      } catch {
        if (active)
          setMessage(
            "طلب الربط غير صالح أو انتهت صلاحيته. أعد المحاولة من التطبيق الذي بدأ الربط.",
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [input]);

  async function approve() {
    setBusy(true);
    setMessage(null);
    try {
      const target = await approveOAuthAuthorizationFn({ data: input });
      window.location.assign(target);
    } catch {
      setMessage("تعذر إكمال الموافقة. أعد المحاولة.");
      setBusy(false);
    }
  }

  async function deny() {
    setBusy(true);
    try {
      const target = await denyOAuthAuthorizationFn({ data: input });
      window.location.assign(target);
    } catch {
      setMessage("تعذر رفض الطلب بأمان. يمكنك إغلاق هذه الصفحة.");
      setBusy(false);
    }
  }

  return (
    <main
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-background px-4 py-10"
    >
      <div className="w-full max-w-lg space-y-6">
        <div className="flex justify-center">
          <BrandLogo />
        </div>
        <Card className="border-border/70 shadow-lg">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <CardTitle>السماح بربط حسابك</CardTitle>
            <CardDescription>راجع التطبيق والصلاحيات المطلوبة قبل المتابعة.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {loading ? (
              <div className="flex justify-center py-8">
                <LoaderCircle className="h-6 w-6 animate-spin text-primary" />
              </div>
            ) : message ? (
              <p role="alert" className="rounded-lg bg-destructive/10 p-4 text-sm text-destructive">
                {message}
              </p>
            ) : (
              <>
                <div className="rounded-xl border bg-muted/40 p-4">
                  <p className="text-sm text-muted-foreground">التطبيق</p>
                  <p className="mt-1 font-bold">{clientName}</p>
                  {input.installation_id && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      معرّف مساحة الربط: <span dir="ltr">{input.installation_id}</span>
                    </p>
                  )}
                  {input.environment === "trial" && (
                    <p className="mt-2">
                      <span className="inline-block rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                        بيئة تجريبية (trial)
                      </span>
                    </p>
                  )}
                  <p className="mt-4 text-sm text-muted-foreground">سيتمكن من</p>
                  <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                    {scopes.map((scope) => (
                      <li key={scope}>
                        {SCOPE_DESCRIPTIONS[scope] ?? scope}
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="text-xs leading-6 text-muted-foreground">
                  يحصل التطبيق فقط على الصلاحيات المذكورة أعلاه المرتبطة بهذا الحساب. يمكنك إلغاء
                  الربط لاحقًا من إعدادات Dafter.
                </p>
                {message && (
                  <p role="alert" className="text-sm text-destructive">
                    {message}
                  </p>
                )}
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Button className="flex-1" disabled={busy} onClick={approve}>
                    {busy ? "جارٍ المتابعة…" : "موافقة وربط"}
                  </Button>
                  <Button className="flex-1" variant="outline" disabled={busy} onClick={deny}>
                    رفض
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
