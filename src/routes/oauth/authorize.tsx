import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Check, LoaderCircle, ShieldAlert, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { decideOAuthConsentFn, inspectOAuthConsentFn } from "@/lib/oauth/integrations.functions";

export const Route = createFileRoute("/oauth/authorize")({
  head: () => ({
    meta: [
      { title: "الموافقة على الربط | Dafter" },
      { name: "description", content: "مراجعة والموافقة على طلب ربط تطبيق معتمد بحسابك في Dafter." },
      { property: "og:title", content: "الموافقة على الربط | Dafter" },
      { property: "og:description", content: "مراجعة والموافقة على طلب ربط تطبيق معتمد بحسابك في Dafter." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OAuthAuthorizePage,
});

type AuthorizeParams = {
  response_type: string | null;
  client_id: string | null;
  redirect_uri: string | null;
  scope: string | null;
  state: string | null;
  code_challenge: string | null;
  code_challenge_method: string | null;
};

type ConsentState =
  | { status: "loading" }
  | {
      status: "ready";
      appName: string;
      appDescription: string;
      scopes: Array<{ scope: string; label: string }>;
      params: AuthorizeParams;
    }
  | { status: "error"; message: string; safeReturnUrl: string | null };

function readParamsFromLocation(): AuthorizeParams {
  const sp = new URLSearchParams(window.location.search);
  return {
    response_type: sp.get("response_type"),
    client_id: sp.get("client_id"),
    redirect_uri: sp.get("redirect_uri"),
    scope: sp.get("scope"),
    state: sp.get("state"),
    code_challenge: sp.get("code_challenge"),
    code_challenge_method: sp.get("code_challenge_method"),
  };
}

function OAuthAuthorizePage() {
  const inspectConsent = useServerFn(inspectOAuthConsentFn);
  const decideConsent = useServerFn(decideOAuthConsentFn);
  const [view, setView] = useState<ConsentState>({ status: "loading" });
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      const { data } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!data.user) {
        const next = `${window.location.pathname}${window.location.search}`;
        window.location.replace(`/auth?next=${encodeURIComponent(next)}`);
        return;
      }

      const params = readParamsFromLocation();
      try {
        const result = await inspectConsent({ data: params });
        if (cancelled) return;
        if (!result.ok) {
          setView({
            status: "error",
            message: result.errorDescription,
            safeReturnUrl: result.safeRedirectErrorUrl,
          });
          return;
        }
        setView({
          status: "ready",
          appName: result.appName,
          appDescription: result.appDescription,
          scopes: result.scopes,
          params,
        });
      } catch {
        if (!cancelled) {
          setView({
            status: "error",
            message: "تعذر التحقق من طلب الربط. يرجى المحاولة مرة أخرى.",
            safeReturnUrl: null,
          });
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [inspectConsent]);

  async function handleDecision(decision: "approve" | "deny") {
    if (view.status !== "ready" || submitting) return;
    setSubmitting(decision);
    try {
      const result = await decideConsent({ data: { ...view.params, decision } });
      if (!result.ok) {
        setView({
          status: "error",
          message: result.errorDescription,
          safeReturnUrl: result.safeRedirectErrorUrl,
        });
        setSubmitting(null);
        return;
      }
      window.location.assign(result.redirectUrl);
    } catch {
      setView({
        status: "error",
        message: "حدث خطأ أثناء تنفيذ القرار. يرجى المحاولة مجددًا.",
        safeReturnUrl: null,
      });
      setSubmitting(null);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-md border-primary/15 shadow-lg">
        <CardHeader className="text-center">
          <BrandLogo className="mx-auto mb-4 w-40" />
          {view.status === "loading" && (
            <>
              <CardTitle className="text-xl">جارٍ التحقق من طلب الربط</CardTitle>
              <CardDescription>يرجى الانتظار لحظة…</CardDescription>
            </>
          )}
          {view.status === "ready" && (
            <>
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <CardTitle className="text-xl">طلب ربط مع {view.appName}</CardTitle>
              <CardDescription>
                يطلب تطبيق {view.appName} الإذن بالاتصال بحسابك في Dafter.
              </CardDescription>
            </>
          )}
          {view.status === "error" && (
            <>
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <CardTitle className="text-xl">تعذر متابعة طلب الربط</CardTitle>
              <CardDescription>{view.message}</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="space-y-5">
          {view.status === "loading" && (
            <div className="flex justify-center py-4">
              <LoaderCircle className="h-7 w-7 animate-spin text-primary" />
            </div>
          )}

          {view.status === "ready" && (
            <>
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4">
                <p className="text-xs font-semibold text-muted-foreground">الصلاحيات المطلوبة:</p>
                <ul className="space-y-2">
                  {view.scopes.map((item) => (
                    <li key={item.scope} className="flex items-center gap-2 text-sm text-foreground">
                      <Check className="h-4 w-4 shrink-0 text-primary" />
                      <span>{item.label}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  className="w-full"
                  disabled={submitting !== null}
                  onClick={() => handleDecision("approve")}
                >
                  {submitting === "approve" && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}
                  موافقة على الربط
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={submitting !== null}
                  onClick={() => handleDecision("deny")}
                >
                  {submitting === "deny" && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}
                  رفض
                </Button>
              </div>
            </>
          )}

          {view.status === "error" && (
            <div className="flex flex-col gap-2">
              {view.safeReturnUrl && (
                <Button asChild variant="outline" className="w-full">
                  <a href={view.safeReturnUrl}>العودة إلى التطبيق</a>
                </Button>
              )}
              <Button asChild className="w-full">
                <Link to="/settings/integrations">العودة إلى التكاملات</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}