import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  AlertCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ModratorOAuthClientCard } from "@/components/admin/modrator-oauth-client-card";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { dispatchPendingModratorEvents } from "@/lib/delivery";

const usersQueryOptions = queryOptions({
  queryKey: ["admin-users-overview"],
  queryFn: async () => {
    const {
      data: profiles,
      error,
      count,
    } = await supabase
      .from("profiles")
      .select("id,email,full_name,is_active,created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) throw error;

    const rows = profiles ?? [];
    const userIds = rows.map((profile) => profile.id);
    const roleRows: { user_id: string; role: string }[] = [];

    if (userIds.length > 0) {
      const result = await supabase
        .from("user_roles")
        .select("user_id,role")
        .in("user_id", userIds)
        .limit(2000);

      if (result.error) throw result.error;
      roleRows.push(...(result.data ?? []));
    }

    const rolesByUser = new Map<string, string[]>();
    for (const row of roleRows) {
      const roles = rolesByUser.get(row.user_id) ?? [];
      roles.push(row.role);
      rolesByUser.set(row.user_id, roles);
    }

    return {
      totalCount: count ?? rows.length,
      users: rows.map((profile) => ({
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        isActive: profile.is_active,
        createdAt: profile.created_at,
        roles: rolesByUser.get(profile.id) ?? [],
      })),
    };
  },
});

export const Route = createFileRoute("/_authenticated/settings/users")({
  head: () => ({
    meta: [
      { title: "المستخدمون | دفتر" },
      { name: "description", content: "استعراض حسابات مستخدمي دفتر وحالات ملفاتهم وأدوارهم." },
    ],
  }),
  component: AdminUsersPage,
});

function AdminUsersPage() {
  const { data, error, isLoading, refetch } = useQuery(usersQueryOptions);
  const [search, setSearch] = useState("");
  const filteredUsers = useMemo(() => {
    const users = data?.users ?? [];
    const normalized = search.trim().toLocaleLowerCase("ar");
    if (!normalized) return users;
    return users.filter((user) =>
      `${user.fullName ?? ""} ${user.email ?? ""}`.toLocaleLowerCase("ar").includes(normalized),
    );
  }, [data?.users, search]);

  if (isLoading) {
    return <UsersPageState message="جارٍ تحميل المستخدمين…" />;
  }

  if (error || !data) {
    return <UsersPageError onRetry={() => void refetch()} />;
  }

  const activeCount = data.users.filter((user) => user.isActive).length;
  const adminCount = data.users.filter((user) => user.roles.includes("admin")).length;
  const inactiveCount = data.users.length - activeCount;

  return (
    <div className="mx-auto max-w-6xl space-y-6" dir="rtl">
      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary">
            <UsersRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">المستخدمون</h1>
            <p className="text-sm text-muted-foreground">
              استعراض الحسابات المسجلة وأدوارها وحالة ملفاتها في دفتر.
            </p>
          </div>
        </div>
      </header>

      <ModratorOAuthClientCard />
      <GovernoratesAdminPanel />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="ملخص المستخدمين">
        <StatCard label="إجمالي الحسابات" value={data.totalCount} icon={UsersRound} />
        <StatCard label="نشطة ضمن المعروض" value={activeCount} icon={UserCheck} />
        <StatCard label="لديها دور أدمن" value={adminCount} icon={ShieldCheck} />
        <StatCard label="غير نشطة ضمن المعروض" value={inactiveCount} icon={UserRound} />
      </section>

      <Card>
        <CardContent className="space-y-4 p-4 md:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-bold">قائمة الحسابات</h2>
              <p className="text-sm text-muted-foreground">
                {filteredUsers.length} نتيجة من {data.users.length} ملف معروض
              </p>
            </div>
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="ابحث بالاسم أو البريد الإلكتروني"
                aria-label="البحث عن مستخدم بالاسم أو البريد الإلكتروني"
                className="pr-9"
              />
            </div>
          </div>

          {filteredUsers.length === 0 ? (
            <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              {data.users.length === 0
                ? "لا توجد ملفات مستخدمين مسجلة حتى الآن."
                : "لا توجد نتائج مطابقة للبحث."}
            </div>
          ) : (
            <>
              <div className="space-y-3 md:hidden">
                {filteredUsers.map((user) => (
                  <article key={user.id} className="rounded-xl border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words font-semibold">
                          {user.fullName || "مستخدم دفتر"}
                        </h3>
                        <p
                          dir="ltr"
                          className="mt-1 break-all text-left text-sm text-muted-foreground"
                        >
                          {user.email || "بريد غير متاح"}
                        </p>
                      </div>
                      <StatusBadge active={user.isActive} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <RoleBadges roles={user.roles} />
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground">
                      تاريخ الانضمام: {formatDate(user.createdAt)}
                    </p>
                  </article>
                ))}
              </div>

              <div className="hidden overflow-x-auto rounded-xl border md:block">
                <table className="w-full min-w-[720px] border-collapse text-right text-sm">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">
                        المستخدم
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        البريد الإلكتروني
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        الأدوار
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        حالة الملف
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        تاريخ الانضمام
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((user) => (
                      <tr key={user.id} className="border-t last:border-b-0">
                        <td className="px-4 py-3 font-medium">{user.fullName || "مستخدم دفتر"}</td>
                        <td dir="ltr" className="px-4 py-3 text-left">
                          {user.email || "—"}
                        </td>
                        <td className="px-4 py-3">
                          <RoleBadges roles={user.roles} />
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge active={user.isActive} />
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {formatDate(user.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {data.totalCount > data.users.length && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              يعرض النظام أحدث {data.users.length} ملفًا من أصل {data.totalCount}. استخدم حدًا أعلى أو
              صفحات إضافية لعرض بقية المستخدمين عند الحاجة.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            الحالة هنا هي حالة ملف المستخدم في التطبيق، والأدوار مصدرها سجل الصلاحيات. لا تعرض
            الصفحة بيانات دخول أو أسرارًا حساسة.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function GovernoratesAdminPanel() {
  const query = useQuery({
    queryKey: ["admin-governorates"],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("governorates")
        .select("id,name,is_active,sync_version,updated_at")
        .order("name");
      if (error) throw error;
      return data as Array<{ id: string; name: string; is_active: boolean; sync_version: number }>;
    },
  });
  const [name, setName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  async function addGovernorate() {
    const normalized = name.trim();
    if (!normalized) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).from("governorates").insert({ name: normalized });
    if (error) {
      window.alert(
        error.code === "23505"
          ? "هذه المحافظة موجودة بالفعل."
          : "تعذر حفظ المحافظة؛ تحقق من صلاحية المدير.",
      );
      return;
    }
    setName("");
    await query.refetch();
    void dispatchPendingModratorEvents();
  }

  async function toggleGovernorate(id: string, active: boolean) {
    setBusyId(id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from("governorates")
      .update({ is_active: active })
      .eq("id", id);
    setBusyId(null);
    if (error) {
      window.alert("تعذر تحديث المحافظة. لا يمكن إيقاف محافظة ما دامت مرتبطة بمناطق نشطة.");
      return;
    }
    await query.refetch();
    void dispatchPendingModratorEvents();
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4 md:p-6">
        <div>
          <h2 className="text-lg font-bold">المحافظات المشتركة</h2>
          <p className="text-sm text-muted-foreground">
            قائمة Dafter المرجعية؛ يمكن للمسؤول إضافة محافظة أو إيقافها. لا تُحذف المعرفات ولا تُربط
            المناطق القديمة تلقائياً.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="اسم محافظة جديدة"
          />
          <Button onClick={() => void addGovernorate()}>إضافة محافظة</Button>
        </div>
        {query.data?.map((governorate) => (
          <div
            key={governorate.id}
            className="flex items-center justify-between gap-3 border-t pt-3"
          >
            <div>
              <p className="font-medium">{governorate.name}</p>
              <p className="text-xs text-muted-foreground">الإصدار {governorate.sync_version}</p>
            </div>
            <Button
              variant="outline"
              disabled={busyId === governorate.id}
              onClick={() => void toggleGovernorate(governorate.id, !governorate.is_active)}
            >
              {governorate.is_active ? "إيقاف" : "إعادة التفعيل"}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function UsersPageState({ message }: { message: string }) {
  return (
    <Card className="mx-auto max-w-2xl">
      <CardContent className="flex items-center justify-center gap-3 p-10 text-sm text-muted-foreground">
        <RefreshCw className="h-5 w-5 animate-spin" />
        {message}
      </CardContent>
    </Card>
  );
}

function UsersPageError({ onRetry }: { onRetry: () => void }) {
  return (
    <Card className="mx-auto max-w-2xl">
      <CardContent className="space-y-4 p-8 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-destructive" />
        <div className="space-y-1">
          <h1 className="text-lg font-bold">تعذر تحميل المستخدمين</h1>
          <p className="text-sm text-muted-foreground">
            حدث خطأ مؤقت أثناء قراءة بيانات المستخدمين. حاول مرة أخرى دون مغادرة الصفحة.
          </p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="mx-auto inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          <RefreshCw className="h-4 w-4" />
          إعادة المحاولة
        </button>
      </CardContent>
    </Card>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: typeof UsersRound;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-xl font-bold tabular-nums">
            {new Intl.NumberFormat("ar-EG").format(value)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function RoleBadges({ roles }: { roles: string[] }) {
  if (roles.length === 0) {
    return (
      <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
        دون دور مسجل
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {roles.map((role) => (
        <span
          key={role}
          className={`rounded-full px-2.5 py-1 text-xs ${role === "admin" ? "bg-primary/10 font-semibold text-primary" : "bg-muted text-muted-foreground"}`}
        >
          {roleLabel(role)}
        </span>
      ))}
    </span>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-1 text-xs ${active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}
    >
      {active ? "نشط" : "غير نشط"}
    </span>
  );
}

function roleLabel(role: string) {
  const labels: Record<string, string> = {
    admin: "مدير النظام",
    admin_staff: "مساعد إداري",
    user: "مستخدم",
    user_staff: "موظف",
  };
  return labels[role] ?? role;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("ar-EG", { dateStyle: "medium" });
}
