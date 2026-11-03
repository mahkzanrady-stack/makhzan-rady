import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/brand-logo";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Dafter | حسابات ومخازن ببساطة" },
      { name: "description", content: "Dafter لإدارة الحسابات والمخازن والطلبات بسهولة." },
      { property: "og:title", content: "Dafter | حسابات ومخازن ببساطة" },
      { property: "og:description", content: "سجّل الدخول أو أنشئ حسابًا جديدًا للبدء." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  // Installed app opens on "/": send signed-in users straight to their dashboard.
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate]);
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
      <BrandLogo className="w-56 sm:w-64" />
      <h1 className="sr-only">Dafter</h1>
      <p className="mt-3 max-w-md text-muted-foreground">
        مرحبًا بك! سجّل الدخول إلى حسابك أو أنشئ حسابًا جديدًا للبدء.
      </p>
      <div className="mt-8 flex gap-3">
        <Button asChild>
          <Link to="/auth">تسجيل الدخول</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/auth">إنشاء حساب</Link>
        </Button>
      </div>
    </div>
  );
}
