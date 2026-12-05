import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { completeIntegrationCallbackFn } from "@/lib/oauth/integrations.functions";

export const Route = createFileRoute("/oauth/callback")({
  head: () => ({
    meta: [
      { title: "إتمام الربط | Dafter" },
      { name: "description", content: "تأكيد إتمام عملية ربط التطبيق بحسابك في Dafter." },
      { property: "og:title", content: "إتمام الربط | Dafter" },
      { property: "og:description", content: "تأكيد إتمام عملية ربط التطبيق بحسابك في Dafter." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OAuthCallbackPage,
});

function OAuthCallbackPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const completeCallback = useServerFn(completeIntegrationCallbackFn);
  const startedRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [testModeError, setTestModeError] = useState(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    async function finish() {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        const next = `${window.location.pathname}${window.location.search}`;
        window.location.replace(`/auth?next=${encodeURIComponent(next)}`);
        return;
      }

      const sp = new URLSearchParams(window.location.search);
      const code = sp.get("code");
      const state = sp.get("state");
      const error = sp.get("error");

      try {
        const result = await completeCallback({ data: { code, state, error } });
        if (!result.ok) {
          setErrorMessage(result.message);
          setTestModeError(result.testConnection === true);
          return;
        }
        if (result.testConnection) {
          toast.success(`نجح اختبار التفويض مع ${result.appName}؛ لم تُحفظ رموز الاختبار.`);
          navigate({ to: "/settings/oauth", replace: true });
        } else {
          await queryClient.invalidateQueries({ queryKey: ["oauth-integrations"] });
          toast.success(`تم ربط ${result.appName} بنجاح.`);
          navigate({ to: "/settings/integrations", replace: true });
        }
      } catch {
        setErrorMessage("حدث خطأ غير متوقع أثناء إتمام الربط. يرجى المحاولة مرة أخرى.");
      }
    }

    void finish();
  }, [completeCallback, navigate, queryClient]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-md border-primary/15 shadow-lg">
        <CardHeader className="text-center">
          <BrandLogo className="mx-auto mb-4 w-40" />
          {errorMessage ? (
            <>
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <CardTitle className="text-xl">لم يكتمل الربط</CardTitle>
              <CardDescription>{errorMessage}</CardDescription>
            </>
          ) : (
            <>
              <CardTitle className="text-xl">جارٍ إتمام الربط</CardTitle>
              <CardDescription>يتم الآن التحقق من الاتصال وتأمين الجلسة…</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4">
          {errorMessage ? (
            <Button asChild className="w-full">
              <Link to={testModeError ? "/settings/oauth" : "/settings/integrations"}>
                {testModeError ? "العودة إلى إدارة OAuth" : "العودة إلى التكاملات"}
              </Link>
            </Button>
          ) : (
            <LoaderCircle className="h-7 w-7 animate-spin text-primary" />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
