import { createFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import {
  Home,
  Package,
  Users,
  LogOut,
  Menu,
  MessageSquare,
  Boxes,
  ClipboardList,
  Truck,
  PackageCheck,
  Undo2,
  RefreshCw,
  UsersRound,
  Link2,
  ArrowDownUp,
  MapPin,
  Database,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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
  { to: "/kassebni-data", label: "بيانات Kassebni", icon: Database },
  { to: "/receipts", label: "الاستلام", icon: PackageCheck },
  { to: "/returns", label: "المرتجعات", icon: Undo2 },
  { to: "/delivery-agents", label: "مناديب الشحن", icon: Truck },
  { to: "/agents", label: "مناطق الشحن", icon: MapPin },
  { to: "/products", label: "المنتجات", icon: Boxes },
  { to: "/suppliers", label: "الموردون", icon: Users },
  { to: "/chat", label: "محادثة ذكية", icon: MessageSquare },
  { to: "/settings/integrations", label: "التطبيقات المرتبطة", icon: Link2 },
] as const;

function AuthenticatedLayout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isDataTransferAdmin, setIsDataTransferAdmin] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    let mounted = true;
    void Promise.resolve(supabase.rpc("is_admin"))
      .then(({ data, error }) => {
        if (mounted) setIsAdmin(!error && data === true);
      })
      .catch(() => {
        if (mounted) setIsAdmin(false);
      });
    void (async () => {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) {
        if (mounted) setIsDataTransferAdmin(false);
        return;
      }
      const { data, error } = await supabase.rpc("has_role", {
        _user_id: userData.user.id,
        _role: "admin",
      });
      if (mounted) setIsDataTransferAdmin(!error && data === true);
    })().catch(() => {
      if (mounted) setIsDataTransferAdmin(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  function handleTouchStart(event: React.TouchEvent<HTMLElement>) {
    if (refreshing) return;
    touchStartY.current = event.touches[0]?.clientY ?? null;
  }

  function handleTouchMove(event: React.TouchEvent<HTMLElement>) {
    const startY = touchStartY.current;
    if (startY === null || refreshing || event.currentTarget.scrollTop > 0) return;
    const currentY = event.touches[0]?.clientY;
    if (currentY === undefined) return;
    const distance = currentY - startY;
    if (distance > 0) {
      event.preventDefault();
      setPullDistance(Math.min(distance * 0.5, 88));
    }
  }

  function handleTouchEnd() {
    const shouldRefresh = pullDistance >= 64;
    touchStartY.current = null;
    if (shouldRefresh) {
      setRefreshing(true);
      setPullDistance(64);
      window.setTimeout(() => window.location.reload(), 120);
    } else {
      setPullDistance(0);
    }
  }

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  const navLinks = (onNavigate?: () => void) => (
    <nav className="flex-1 space-y-1.5 p-3">
      {[
        ...NAV,
        ...(isAdmin
          ? [{ to: "/settings/users" as const, label: "المستخدمون", icon: UsersRound }]
          : []),
        ...(isDataTransferAdmin
          ? [
              {
                to: "/data-transfer-reference" as const,
                label: "مرجعية نقل البيانات",
                icon: ArrowDownUp,
              },
            ]
          : []),
      ].map((item) => (
        <Link
          key={item.to}
          to={item.to}
          onClick={onNavigate}
          activeOptions={{ exact: true }}
          className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          activeProps={{
            className:
              "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm hover:bg-sidebar-primary hover:text-sidebar-primary-foreground",
          }}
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
      <main
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {(pullDistance > 0 || refreshing) && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "جارٍ التحديث…" : pullDistance >= 64 ? "اترك للتحديث" : "اسحب للتحديث"}
          </div>
        )}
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
            <SheetContent
              side="right"
              className="flex w-64 flex-col border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
            >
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
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
            className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-sidebar-border px-2.5 text-xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent"
          >
            <LogOut className="h-4 w-4" />
            <span>تسجيل الخروج</span>
          </button>
        </header>

        <div className="mx-auto min-h-0 w-full max-w-6xl shrink-0 p-4 md:p-7 lg:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
