import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { LoaderCircle } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import {
  completeExternalConnectionFn,
  resolveExternalProviderByStateFn,
} from "@/lib/oauth/oauth.functions";

const searchSchema = z.object({
  code: z.string().optional(),
  state: z.string().optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

export const Route = createFileRoute("/oauth/callback")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "استكمال ربط التطبيق | دفتر" },
      { name: "description", content: "استكمال تفويض ربط التطبيق الخارجي بحساب دفتر." },
      { property: "og:title", content: "استكمال ربط التطبيق | دفتر" },
      { property: "og:description", content: "التحقق من نتيجة التفويض واستكمال الربط بأمان." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  validateSearch: (search) => searchSchema.parse(search),
  component: OAuthCallbackPage,
});

function OAuthCallbackPage() {
  const search = Route.useSearch();
  const [message, setMessage] = useState("جارٍ التحقق من استجابة التطبيق…");
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const params = new URLSearchParams();
      if (search.code) params.set("code", search.code);
      if (search.state) params.set("state", search.state);
      if (search.error) params.set("error", search.error);
      if (search.error_description) params.set("error_description", search.error_description);
      const next = `/oauth/callback${params.size ? `?${params.toString()}` : ""}`;
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        window.location.replace(`/auth?next=${encodeURIComponent(next)}`);
        return;
      }
      if (search.error) {
        if (active) {
          setIsError(true);
          setMessage(
            search.error === "access_denied"
              ? "تم رفض طلب الربط من التطبيق."
              : "تعذر إكمال التفويض لدى التطبيق.",
          );
        }
        return;
      }
      if (!search.code || !search.state) {
        if (active) {
          setIsError(true);
          setMessage("استجابة التفويض غير مكتملة. ابدأ الربط من جديد.");
        }
        return;
      }
      try {
        // Resolve the provider from the pending PKCE state first, then
        // complete exactly once for that provider — a wrong-provider
        // attempt must never consume another provider's state.
        const provider = await resolveExternalProviderByStateFn({
          data: { state: search.state },
        });
        if (!provider) throw new Error("oauth_state_invalid");
        await completeExternalConnectionFn({
          data: { provider, code: search.code, state: search.state },
        });
        if (active) {
          setMessage("تم الربط بنجاح. جارٍ العودة إلى التطبيقات المرتبطة…");
          window.location.replace("/settings/integrations");
        }
      } catch {
        if (active) {
          setIsError(true);
          setMessage(
            "تعذر التحقق من callback أو تخزين الرموز. ابدأ محاولة ربط جديدة؛ لا تُعد استخدام هذا الرابط.",
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [search]);

  return (
    <main
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-background px-4 py-10"
    >
      <div className="w-full max-w-lg space-y-6">
        <div className="flex justify-center">
          <BrandLogo />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{isError ? "لم يكتمل الربط" : "ربط التطبيق"}</CardTitle>
          </CardHeader>
          <CardContent className="flex items-center gap-3">
            {!isError && <LoaderCircle className="h-5 w-5 animate-spin text-primary" />}
            <p
              role={isError ? "alert" : "status"}
              className={isError ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
            >
              {message}
            </p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
