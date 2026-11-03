import { createFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { Home, Package, Users, LogOut, Menu, MessageSquare, Boxes, ClipboardList, Truck, PackageCheck, Undo2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { BrandLogo } from "@/components/brand-logo";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // Visitors without a session, or with an expired/invalid one, go to /auth.
    let user = null;
    try {
      const { data, error } = await supabase.auth.getUser();
      if (!error) user = data.user;
      else if (error.status === 401 || error.status === 403) {
        // Token rejected by the server (revoked user/session): clear it locally once.
        // Missing sessions are NOT signed out again — that would re-trigger SIGNED_OUT in a loop.
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      }
    } catch (err) {
      console.error("[auth] session check failed", err);
    }
    if (!user) throw redirect({ to: "/auth" });
    return { user };
  },
  component: AuthenticatedLayout,
});

const NAV = [
  { to: "/dashboard", label: "نظرة عامة", icon: Home },
  { to: "/operations", label: "العمليات", icon: Package },
  { to: "/orders", label: "الطلبات", icon: ClipboardList },
  { to: "/receipts", label: "الاستلام", icon: PackageCheck },
  { to: "/returns", label: "المرتجعات", icon: Undo2 },
  { to: "/agents", label: "المناديب والشحن", icon: Truck },
  { to: "/products", label: "المنتجات", icon: Boxes },
  { to: "/suppliers", label: "الموردون", icon: Users },
  { to: "/chat", label: "محادثة ذكية", icon: MessageSquare },
] as const;

function AuthenticatedLayout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  const navLinks = (onNavigate?: () => void) => (
    <nav className="flex-1 space-y-1.5 p-3">
      {NAV.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          onClick={onNavigate}
          activeOptions={{ exact: true }}
          className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          activeProps={{ className: "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm hover:bg-sidebar-primary hover:text-sidebar-primary-foreground" }}
        >
          <item.icon className="h-4 w-4 shrink-0" />
          {item.label}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="flex h-screen bg-background">
      {/* القائمة الجانبية — شاشات كبيرة فقط */}
      <aside className="hidden w-60 shrink-0 flex-col border-l border-sidebar-border bg-sidebar md:flex">
        <div className="border-b border-sidebar-border px-5 py-5">
          <BrandLogo compact lightText />
          <p className="text-xs text-sidebar-foreground/55">حسابات ومخازن ببساطة</p>
        </div>
        {navLinks()}
        <div className="border-t border-sidebar-border p-3">
          <button
            onClick={handleSignOut}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground/65 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            تسجيل الخروج
          </button>
        </div>
      </aside>

      {/* المحتوى */}
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {/* شريط علوي للموبايل */}
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-sidebar-border bg-sidebar px-4 py-3 text-sidebar-foreground shadow-sm md:hidden">
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <button
                aria-label="القائمة"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-sidebar-border text-sidebar-foreground"
              >
                <Menu className="h-5 w-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-64 flex-col border-sidebar-border bg-sidebar p-0 text-sidebar-foreground">
              <div className="border-b border-sidebar-border px-5 py-5">
                <BrandLogo compact lightText />
                <p className="text-xs text-sidebar-foreground/55">حسابات ومخازن ببساطة</p>
              </div>
              {navLinks(() => setMenuOpen(false))}
              <div className="border-t border-sidebar-border p-3">
                <button
                  onClick={handleSignOut}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground/65 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                >
                  <LogOut className="h-4 w-4 shrink-0" />
                  تسجيل الخروج
                </button>
              </div>
            </SheetContent>
          </Sheet>
          <BrandLogo compact lightText className="min-w-0 flex-1" imageClassName="h-8 w-10" />
        </header>

        <div className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-7 lg:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
