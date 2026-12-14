import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Plus, Pencil, MapPin } from "lucide-react";
import { AccordionCard, EmptyState, StatusPill } from "@/components/data-cards";
import { toast } from "sonner";
import {
  dispatchPendingModratorEvents,
  selectCls,
  useGovernorates,
  useRefreshAll,
  useZones,
  type Zone,
} from "@/lib/delivery";

export const Route = createFileRoute("/_authenticated/agents")({
  head: () => ({
    meta: [
      { title: "مناطق الشحن والمحافظات | دفتر" },
      {
        name: "description",
        content: "إدارة مناطق الشحن والمحافظات وربط المناطق الجغرافية بتعريفات التوصيل.",
      },
      { property: "og:title", content: "مناطق الشحن والمحافظات | دفتر" },
      {
        property: "og:description",
        content: "إدارة مناطق الشحن والمحافظات وربط المناطق الجغرافية بتعريفات التوصيل.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AgentsPage,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function AgentsPage() {
  const { data: zones } = useZones();
  const { data: governorates, isLoading: isLoadingGovernorates } = useGovernorates();
  const refresh = useRefreshAll();
  const [zoneDlg, setZoneDlg] = useState<Partial<Zone> | null>(null);
  const [busy, setBusy] = useState(false);
  const [governorateName, setGovernorateName] = useState("");
  const [addingGovernorate, setAddingGovernorate] = useState(false);
  const [busyGovernorateIds, setBusyGovernorateIds] = useState<string[]>([]);

  async function saveZone() {
    const z = zoneDlg;
    if (!z) return;
    if (!z.name?.trim()) {
      toast.error("اكتب اسم المنطقة");
      return;
    }
    setBusy(true);
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) {
      setBusy(false);
      toast.error("تعذر تحديد المستخدم");
      return;
    }
    const row = {
      name: z.name.trim(),
      notes: z.notes || null,
      is_active: z.is_active ?? true,
      governorate_id: z.governorate_id || null,
    };
    const { error } = z.id
      ? await db.from("delivery_zones").update(row).eq("id", z.id)
      : await db.from("delivery_zones").insert({ ...row, user_id: u.user.id });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("تم الحفظ");
    setZoneDlg(null);
    void dispatchPendingModratorEvents();
    refresh();
  }
  async function addGovernorate() {
    const name = governorateName.trim();
    if (!name) {
      toast.error("اكتب اسم المحافظة");
      return;
    }
    setAddingGovernorate(true);
    try {
      const { error } = await db.from("governorates").insert({ name });
      if (error) {
        toast.error(error.code === "23505" ? "هذه المحافظة موجودة بالفعل" : error.message);
        return;
      }
      setGovernorateName("");
      toast.success("تمت إضافة المحافظة");
      void dispatchPendingModratorEvents();
      refresh();
    } catch {
      toast.error("تعذر إضافة المحافظة");
    } finally {
      setAddingGovernorate(false);
    }
  }
  async function toggleGovernorate(id: string, active: boolean) {
    setBusyGovernorateIds((ids) => [...ids, id]);
    try {
      const { error } = await db.from("governorates").update({ is_active: active }).eq("id", id);
      if (error) {
        toast.error(
          active ? "تعذر تفعيل المحافظة" : "تعذر إيقاف المحافظة؛ قد تكون مرتبطة بمناطق شحن نشطة.",
        );
        return;
      }
      toast.success(active ? "تم تفعيل المحافظة" : "تم إيقاف المحافظة");
      void dispatchPendingModratorEvents();
      refresh();
    } catch {
      toast.error("تعذر تحديث المحافظة");
    } finally {
      setBusyGovernorateIds((ids) => ids.filter((busyId) => busyId !== id));
    }
  }
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">مناطق الشحن والمحافظات</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          إدارة مناطق التوصيل والمحافظات وربطها بخدمات الشحن.
        </p>
      </header>

      <AccordionCard
        icon={<MapPin className="size-4" />}
        title="مناطق الشحن"
        subtitle={`${zones?.length ?? 0} منطقة`}
      >
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setZoneDlg({ is_active: true })}>
            <Plus className="ml-1 h-4 w-4" />
            إضافة منطقة
          </Button>
        </div>
        {!zones ? (
          <p className="py-8 text-center text-sm text-muted-foreground">جاري التحميل...</p>
        ) : !zones.length ? (
          <EmptyState title="لا توجد مناطق شحن بعد" />
        ) : (
          <div className="divide-y divide-border">
            {zones.map((z) => (
              <div
                key={z.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-secondary">{z.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <StatusPill tone={z.is_active ? "success" : "muted"}>
                      {z.is_active ? "نشطة" : "موقوفة"}
                    </StatusPill>
                    {z.governorate ? (
                      <span className="text-xs text-muted-foreground">{z.governorate.name}</span>
                    ) : (
                      <span className="text-xs text-amber-700">لم تُربط بمحافظة بعد</span>
                    )}
                    {z.notes && <span className="text-xs text-muted-foreground">{z.notes}</span>}
                  </div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`تعديل ${z.name}`}
                  title={`تعديل ${z.name}`}
                  onClick={() => setZoneDlg(z)}
                >
                  <Pencil className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </AccordionCard>

      <AccordionCard
        icon={<MapPin className="size-4" />}
        title="المحافظات"
        subtitle={`${governorates?.length ?? 0} محافظة`}
      >
        <p className="text-sm text-muted-foreground">
          قائمة المحافظات المرجعية التي ترتبط بها مناطق الشحن.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={governorateName}
            onChange={(event) => setGovernorateName(event.target.value)}
            placeholder="اسم محافظة جديدة"
            aria-label="اسم محافظة جديدة"
          />
          <Button
            disabled={addingGovernorate || !governorateName.trim()}
            onClick={() => void addGovernorate()}
          >
            {addingGovernorate ? "جارٍ الإضافة…" : "إضافة محافظة"}
          </Button>
        </div>
        {isLoadingGovernorates ? (
          <p className="py-4 text-center text-sm text-muted-foreground">جاري تحميل المحافظات...</p>
        ) : !governorates ? (
          <EmptyState title="تعذر تحميل المحافظات" />
        ) : !governorates.length ? (
          <EmptyState title="لا توجد محافظات بعد" />
        ) : (
          <div className="divide-y divide-border">
            {governorates.map((governorate) => (
              <div
                key={governorate.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <p className="font-bold text-secondary">{governorate.name}</p>
                  <StatusPill tone={governorate.is_active ? "success" : "muted"}>
                    {governorate.is_active ? "نشطة" : "موقوفة"}
                  </StatusPill>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyGovernorateIds.includes(governorate.id)}
                  onClick={() => void toggleGovernorate(governorate.id, !governorate.is_active)}
                >
                  {busyGovernorateIds.includes(governorate.id)
                    ? "جارٍ التحديث…"
                    : governorate.is_active
                      ? "إيقاف"
                      : "إعادة التفعيل"}
                </Button>
              </div>
            ))}
          </div>
        )}
      </AccordionCard>

      <Dialog open={!!zoneDlg} onOpenChange={(o) => !o && setZoneDlg(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{zoneDlg?.id ? "تعديل" : "إضافة"} منطقة توصيل</DialogTitle>
          </DialogHeader>
          {zoneDlg && (
            <div className="space-y-3">
              <div>
                <Label>اسم المنطقة</Label>
                <Input
                  value={zoneDlg.name ?? ""}
                  onChange={(e) => setZoneDlg({ ...zoneDlg, name: e.target.value })}
                />
              </div>
              <div>
                <Label>المحافظة</Label>
                <select
                  className={selectCls}
                  value={zoneDlg.governorate_id ?? ""}
                  onChange={(e) =>
                    setZoneDlg({ ...zoneDlg, governorate_id: e.target.value || null })
                  }
                >
                  <option value="">اختر محافظة — تظل المنطقة غير مفعلة للمزامنة حتى الربط</option>
                  {(governorates ?? []).map((governorate) => (
                    <option
                      key={governorate.id}
                      value={governorate.id}
                      disabled={!governorate.is_active}
                    >
                      {governorate.name}
                      {governorate.is_active ? "" : " (غير نشطة)"}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">
                  لا يتم تعيين محافظة للمناطق القديمة تلقائياً؛ اختر الربط المعتمد يدويًا.
                </p>
              </div>
              <div>
                <Label>ملاحظات</Label>
                <Input
                  value={zoneDlg.notes ?? ""}
                  onChange={(e) => setZoneDlg({ ...zoneDlg, notes: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={zoneDlg.is_active ?? true}
                  onChange={(e) => setZoneDlg({ ...zoneDlg, is_active: e.target.checked })}
                />
                نشطة
              </label>
              <Button disabled={busy} onClick={saveZone} className="w-full">
                حفظ
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
