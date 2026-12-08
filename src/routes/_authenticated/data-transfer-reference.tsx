import { createFileRoute, redirect } from "@tanstack/react-router";
import { ArrowDownUp, ChevronDown, ClipboardCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";

type ReferenceEntry = {
  section_id: string;
  item_index: number;
  item_title: string;
  side: "ours" | "other";
  content: string;
};

type StoredReferenceEntry = ReferenceEntry & { updated_at: string };

function entryKey(sectionId: string, itemIndex: number, side: ReferenceEntry["side"]) {
  return `${sectionId}:${itemIndex}:${side}`;
}

const OUR_ITEMS = [
  "استقلالية النظام",
  "حماية الاتصال والأسرار (Security & Secrets)",
  "عزل الصلاحيات بقاعدة البيانات (Database Access Control)",
  "اختبارات إثبات الأمان والجاهزية (Security Verification)",
  "تحديد مصادر البيانات",
  "استخراج البيانات",
  "تجهيز البيانات",
  "تحويل البيانات",
  "معالجة البيانات المستقبلة",
  "دعم تعدد الأطراف",
  "قابلية التوسع والتطوير",
  "آلية الإرسال (Outbound)",
  "آلية الاستقبال (Inbound)",
  "صندوق الصادر (Transactional Outbox)",
  "إدارة طوابير النقل (Queue Management)",
  "تشغيل الإرسال التلقائي (Background Dispatcher)",
  "قابلية التوسع والتوافق (Extensibility)",
  "ذرية الحفظ والتحديث",
  "عزل البيانات",
  "إدارة الإخفاق النهائي (Dead-Letter)",
  "اختبارات القبول (Acceptance Tests)",
  "إرسال البيانات (Outbound Sync)",
  "استقبال البيانات (Inbound Sync)",
  "تتبع التحديثات (Change Tracking)",
  "إدارة طابور العمليات (Queue Management)",
  "تسجيل العمليات ومراقبتها (Audit & Monitoring)",
  "الاختبارات والتحقق من الاستقرار (Integration Reliability Testing)",
];

const NON_MATCHING_ITEMS = [
  "هوية التطبيق",
  "هوية التطبيق (Application Identity)",
  "هوية الحسابات الشخصية",
  "هوية المستخدم والحساب (User Identity)",
  "إدارة الاتصال والحسابات المرتبطة",
  "كتالوج أنواع البيانات (Data Entities)",
  "قاموس البيانات (Data Dictionary)",
  "تصنيف الحقول (Field Classification)",
  "معرفات البيانات (Identifiers)",
  "ملكية البيانات (Data Ownership)",
  "العلاقات بين البيانات (Data Relationships)",
  "التبعيات والقيود (Dependencies & Constraints)",
  "قواعد المواءمة والتحويل (Mapping & Transformation)",
  "تحديد نطاق البيانات",
  "تحديد ملكية البيانات ومصدر الحقيقة",
  "إدارة المعرفات والربط",
  "روابط الاتصال (URLs)",
  "تتبع عمليات النقل (Delivery Tracking)",
  "التحقق من توافق البيانات",
  "مطابقة السجلات",
  "تحديد إجراءات المعالجة",
  "التحقق من العلاقات والمرجعيات",
  "التحقق من اتساق البيانات",
  "تسجيل العمليات والأخطاء",
  "تسجيل العمليات (Operation Logging)",
];

const EXACT_MATCH_ITEMS = [
  "تعريف الاتصال",
  "ربط الحسابات الشخصية",
  "المصادقة وتوثيق الهوية (Authentication)",
  "الصلاحيات ونطاق العمليات (Scopes & Permissions)",
  "تحديد الحساب المستهدف (Target Account Resolution)",
  "توقيع الرسائل والتحقق منها (Message Signing)",
  "إدارة الاتصالات والإبطال (Connection Lifecycle)",
  "اتجاهات تبادل البيانات (Data Exchange Directions)",
  "عقود البيانات (Data Contracts)",
  "قواعد التحقق من البيانات (Data Validation)",
  "إصدارات البيانات والعقود (Schema & Contract Versioning)",
  "توحيد هيكل البيانات",
  "التحقق من صحة البيانات",
  "دعم المزامنة الأولية والتاريخية",
  "دعم التحديثات الجزئية والكاملة",
  "تتبع إصدارات البيانات",
  "نقاط النهاية (Endpoints)",
  "طلبات الاتصال (HTTP Requests)",
  "ترويسات الطلبات (Headers)",
  "بنية البيانات (Payload Structure)",
  "منع التكرار (Idempotency)",
  "تأكيد الاستلام (Acknowledgement)",
  "إعادة المحاولة (Retry Mechanism)",
  "إدارة المهلات والأخطاء (Timeout & Error Handling)",
  "الاستعلام عن حالة النقل (Status Inquiry)",
  "منع حلقات التكرار (Echo Loop Prevention)",
  "التحقق من هوية مصدر البيانات",
  "التحقق من الصلاحيات",
  "التحقق من سلامة البيانات",
  "منع التكرار",
  "معالجة التعارض",
  "التعامل مع الفشل والاستعادة",
  "إصدارات البيانات والعقود",
  "التحقق من نجاح الحفظ والإرسال",
  "تأكيد العمليات (Acknowledgment)",
  "استجابات النجاح (Success Responses)",
  "استجابات الرفض (Rejection Responses)",
  "معالجة الأخطاء (Error Handling)",
  "إعادة المحاولة (Retry Mechanism)",
  "منع تكرار العمليات (Idempotency)",
  "التعافي واستعادة العمليات (Recovery)",
  "منع التكرار (Idempotency)",
  "ترتيب العمليات والإصدارات (Ordering & Versioning)",
  "إدارة التعارضات (Conflict Management)",
  "إعادة المحاولة والتعافي (Retry & Recovery)",
  "المزامنة الأولية وإعادة المزامنة (Initial & Reconciliation Sync)",
  "منع حلقات المزامنة (Echo Prevention)",
];

export const Route = createFileRoute("/_authenticated/data-transfer-reference")({
  beforeLoad: async () => {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) throw redirect({ to: "/dashboard" });
    const { data, error } = await supabase.rpc("has_role", {
      _user_id: userData.user.id,
      _role: "admin",
    });
    if (error || data !== true) throw redirect({ to: "/dashboard" });
  },
  head: () => ({
    meta: [
      { title: "مرجعية نقل البيانات | دفتر" },
      { name: "description", content: "مرجع إداري لعناصر معمارية نقل البيانات والتكامل." },
    ],
  }),
  component: DataTransferReferencePage,
});

function DataTransferReferencePage() {
  const [values, setValues] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"loading" | "saving" | "saved" | "error">("loading");
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const pendingRef = useRef(new Map<string, ReferenceEntry>());
  const timersRef = useRef(new Map<string, number>());
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(false);

  useEffect(() => {
    let active = true;
    const timers = timersRef.current;
    mountedRef.current = true;
    setLoaded(false);
    setLoadError(null);
    setSaveState("loading");

    async function loadEntries() {
      // The table is created by the matching Supabase migration and gated by RLS.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("data_transfer_reference_entries")
        .select("section_id,item_index,item_title,side,content,updated_at")
        .limit(171);

      if (!active) return;
      if (error) {
        setLoadError("تعذر تحميل النصوص المحفوظة. أعد المحاولة قبل بدء التحرير.");
        setSaveState("error");
        setLoaded(false);
        return;
      }

      const nextValues: Record<string, string> = {};
      for (const row of (data ?? []) as StoredReferenceEntry[]) {
        nextValues[entryKey(row.section_id, row.item_index, row.side)] = row.content;
      }
      setValues(nextValues);
      pendingRef.current.clear();
      setLoaded(true);
      setSaveState("saved");
    }

    void loadEntries();
    return () => {
      active = false;
      mountedRef.current = false;
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, [loadAttempt]);

  function flushPending() {
    const performSave = async () => {
      const batch = Array.from(pendingRef.current.values());
      if (batch.length === 0) return;
      pendingRef.current.clear();
      if (mountedRef.current) setSaveState("saving");

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any)
        .from("data_transfer_reference_entries")
        .upsert(batch, { onConflict: "section_id,item_index,side" });

      if (error) {
        for (const entry of batch) {
          const key = entryKey(entry.section_id, entry.item_index, entry.side);
          if (!pendingRef.current.has(key)) pendingRef.current.set(key, entry);
        }
        if (mountedRef.current) setSaveState("error");
        return;
      }

      if (mountedRef.current) {
        if (pendingRef.current.size > 0) {
          setSaveState("saving");
        } else {
          setSaveState("saved");
          setLastSaved(
            new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }),
          );
        }
      }
    };

    const queuedSave = saveQueueRef.current.then(performSave, performSave);
    saveQueueRef.current = queuedSave.catch(() => {});
    return queuedSave;
  }

  function handleEdit(entry: ReferenceEntry) {
    const key = entryKey(entry.section_id, entry.item_index, entry.side);
    setValues((current) => ({ ...current, [key]: entry.content }));
    pendingRef.current.set(key, entry);
    setSaveState("saving");
    const oldTimer = timersRef.current.get(key);
    if (oldTimer !== undefined) window.clearTimeout(oldTimer);
    timersRef.current.set(
      key,
      window.setTimeout(() => {
        timersRef.current.delete(key);
        void flushPending();
      }, 700),
    );
  }

  function handleBlur(entry: ReferenceEntry) {
    const key = entryKey(entry.section_id, entry.item_index, entry.side);
    pendingRef.current.set(key, entry);
    const timer = timersRef.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    timersRef.current.delete(key);
    void flushPending();
  }

  function saveNow() {
    for (const timer of timersRef.current.values()) window.clearTimeout(timer);
    timersRef.current.clear();
    void flushPending();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6" dir="rtl">
      <header className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <ArrowDownUp className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">مرجعية نقل البيانات</h1>
            <p className="text-sm text-muted-foreground">
              مرجع إداري لعناصر التكامل ونقل البيانات.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
          <ClipboardCheck className="h-4 w-4 shrink-0 text-primary" />
          <span>99 عنصرًا · 171 خانة نصية</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
          <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
            {!loaded
              ? (loadError ?? "جارٍ تحميل النصوص المحفوظة…")
              : saveState === "saving"
                ? "جارٍ حفظ التغييرات…"
                : saveState === "error"
                  ? "تعذر حفظ بعض التغييرات؛ أعد المحاولة."
                  : lastSaved
                    ? `تم الحفظ تلقائيًا · ${lastSaved}`
                    : "الحفظ تلقائي بعد التعديل"}
          </p>
          <div className="flex items-center gap-2">
            {loadError && (
              <Button type="button" variant="outline" onClick={() => setLoadAttempt((n) => n + 1)}>
                إعادة التحميل
              </Button>
            )}
            <Button type="button" variant="outline" disabled={!loaded} onClick={saveNow}>
              حفظ الآن
            </Button>
          </div>
        </div>
      </header>

      <ReferenceSection
        title="عناصر خاصة بنا"
        description="27 عنصرًا · خانة واحدة لكل عنصر"
        items={OUR_ITEMS}
        sectionId="ours"
        fields={1}
        values={values}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="عناصر يعرفها التطبيق الآخر لكن لا يشترط التطابق"
        description="25 عنصرًا · خانتان لكل عنصر"
        items={NON_MATCHING_ITEMS}
        sectionId="non-matching"
        fields={2}
        values={values}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="عناصر التطابق الكامل"
        description="47 عنصرًا · خانتان لكل عنصر"
        items={EXACT_MATCH_ITEMS}
        sectionId="exact-match"
        fields={2}
        values={values}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
    </div>
  );
}

function ReferenceSection({
  title,
  description,
  items,
  sectionId,
  fields,
  values,
  loaded,
  onEdit,
  onBlur,
}: {
  title: string;
  description: string;
  items: string[];
  sectionId: string;
  fields: 1 | 2;
  values: Record<string, string>;
  loaded: boolean;
  onEdit: (entry: ReferenceEntry) => void;
  onBlur: (entry: ReferenceEntry) => void;
}) {
  return (
    <section className="space-y-4" aria-label={title}>
      <div className="flex flex-wrap items-end justify-between gap-2 border-b pb-3">
        <h2 className="text-lg font-bold text-foreground">{title}</h2>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-3">
        {items.map((item, index) => {
          const itemIndex = index + 1;
          const oursEntry: ReferenceEntry = {
            section_id: sectionId,
            item_index: itemIndex,
            item_title: item,
            side: "ours",
            content: values[entryKey(sectionId, itemIndex, "ours")] ?? "",
          };
          const otherEntry: ReferenceEntry = {
            section_id: sectionId,
            item_index: itemIndex,
            item_title: item,
            side: "other",
            content: values[entryKey(sectionId, itemIndex, "other")] ?? "",
          };

          return (
            <Card key={`${sectionId}-${index}`} className="overflow-hidden p-0">
              <Collapsible defaultOpen={false}>
                <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 p-4 text-right transition-colors hover:bg-muted/40 md:p-5">
                  <span className="flex min-w-0 items-start gap-3 text-sm font-semibold leading-6 md:text-base">
                    <span
                      className="grid h-7 min-w-7 shrink-0 place-items-center rounded-full bg-primary/10 px-2 text-xs font-bold tabular-nums text-primary"
                      aria-label={`رقم العنصر ${index + 1}`}
                    >
                      {index + 1}
                    </span>
                    <span>{item}</span>
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <CardContent className="space-y-4 border-t p-4 md:p-5">
                    <div className={fields === 2 ? "grid gap-3 md:grid-cols-2" : "grid"}>
                      {fields === 1 ? (
                        <Textarea
                          value={oursEntry.content}
                          disabled={!loaded}
                          onChange={(event) =>
                            onEdit({ ...oursEntry, content: event.target.value })
                          }
                          onBlur={(event) => onBlur({ ...oursEntry, content: event.target.value })}
                          aria-label={`العنصر ${index + 1}: ${item}`}
                          rows={3}
                          className="min-h-24 resize-y"
                        />
                      ) : (
                        <>
                          <div className="space-y-2">
                            <label
                              htmlFor={`${sectionId}-${index}-ours`}
                              className="text-xs font-semibold text-primary"
                            >
                              تطبيقنا
                            </label>
                            <Textarea
                              id={`${sectionId}-${index}-ours`}
                              value={oursEntry.content}
                              disabled={!loaded}
                              onChange={(event) =>
                                onEdit({ ...oursEntry, content: event.target.value })
                              }
                              onBlur={(event) =>
                                onBlur({ ...oursEntry, content: event.target.value })
                              }
                              aria-label={`تطبيقنا — العنصر ${index + 1}: ${item}`}
                              rows={3}
                              className="min-h-24 resize-y border-primary/20 focus-visible:ring-primary/30"
                            />
                          </div>
                          <div className="space-y-2">
                            <label
                              htmlFor={`${sectionId}-${index}-other`}
                              className="text-xs font-semibold text-teal-700 dark:text-teal-300"
                            >
                              تطبيق الطرف الثاني
                            </label>
                            <Textarea
                              id={`${sectionId}-${index}-other`}
                              value={otherEntry.content}
                              disabled={!loaded}
                              onChange={(event) =>
                                onEdit({ ...otherEntry, content: event.target.value })
                              }
                              onBlur={(event) =>
                                onBlur({ ...otherEntry, content: event.target.value })
                              }
                              aria-label={`تطبيق الطرف الثاني — العنصر ${index + 1}: ${item}`}
                              rows={3}
                              className="min-h-24 resize-y border-teal-600/20 focus-visible:ring-teal-600/30"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </CardContent>
                </CollapsibleContent>
              </Collapsible>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
