import { createFileRoute, redirect } from "@tanstack/react-router";
import { ArrowDownUp, ChevronDown, ClipboardCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  displayReferenceContent,
  getDefaultReferenceContent,
} from "@/lib/data-transfer-reference-defaults";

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
  "استقلالية النظام وتشغيل الخدمات (System Autonomy)",
  "إدارة وحماية الأسرار والمفاتيح (Secrets Vault & AES-256-GCM)",
  "عزل الصلاحيات وسياسات الأمان بقاعدة البيانات (RLS Policies & Access Control)",
  "اختبارات إثبات الأمان والجاهزية (Security & Integration Test Suite)",
  "تحديد مصادر البيانات ونقاط الحقيقة (Data Sources & Source of Truth)",
  "استخراج وتجميع بيانات الأحداث (Data Extraction & Snapshotting)",
  "تجهيز الحمولات وتغليف الرسائل (Payload Assembly & Envelope Packaging)",
  "تحويل ومواءمة البيانات الداخلية (Internal Data Transformation)",
  "معالجة وتوزيع البيانات المستقبلة (Inbound Processing & Ingestion)",
  "دعم تعدد الأطراف والمستأجرين (Multi-Tenancy Isolation)",
  "قابلية التوسع المعماري وتوافق الخدمات (Architecture Extensibility)",
  "آلية الإرسال الخارجي الموقّع (Outbound Dispatch Pipeline)",
  "آلية الاستقبال والتحقق من الحمولات (Inbound Webhook Pipeline)",
  "جدول صندوق الصادر المضمون (Transactional Outbox - integration_outbox_events)",
  "مشغلات التقاط التغييرات الآلية بقاعدة البيانات (Database Event Triggers & Version Bumping)",
  "تشغيل الإرسال التلقائي ومجدول الخلفية (Background Dispatcher & Cron Worker) (متطلب مستقبلي)",
  "ذرية الحفظ والعمليات المتزامنة (Transaction Atomicity & RPC Operations)",
  "آلية كبح الصدى الداخلي للأحداث (Internal Echo Suppression Logic)",
  "إدارة طوابير المعالجة والتراجع الزمني (Queue Backoff & Retry Logic)",
  "إدارة الإخفاق النهائي وصندوق الرسائل الميتة (Dead-Letter Queue - DLQ) (متطلب مستقبلي)",
  "تسجيل ومراقبة أحداث الصندوق الصادر (Outbox Audit & Event Monitoring)",
  "سجل تدقيق العمليات والحمولات الواردة (Inbound Audit Logging) (متطلب مستقبلي)",
  "اختبارات القبول وضمان استقرار التكامل (Acceptance & Reliability Tests)",
];

const NON_MATCHING_ITEMS = [
  "هوية التطبيقين والتعريف المتبادل (Application Identity)",
  "هوية المستخدم والحساب الشخصي (User & Account Identity)",
  "إدارة الاتصال وتثبيت الربط المشترك (Connection & Installation Management)",
  "كتالوج الكيانات المشتركة القابلة للتبادل (Data Entities Catalog)",
  "قاموس البيانات ومصطلحات الحقول (Data Dictionary & Schema Definitions)",
  "تصنيف الحقول الإلزامية والاختيارية (Field Classification & Nullability)",
  "منظومة المعرفات ومفاتيح الربط التبادلي (Identifiers & External ID Mapping)",
  "ملكية البيانات وتحديد مصدر الحقيقة لكل كيان (Data Ownership & Source of Truth)",
  "العلاقات والتبعيات والقيود المرجعية (Data Relationships, Constraints & Foreign Keys)",
  "قواعد مواءمة وتحويل البيانات والحالات (Mapping Rules & Status Enums)",
  "تحديد نطاق صلاحيات البيانات وعزل المستأجر (Data Scoping & Boundaries)",
  "روابط وعناوين الاتصال ومسارات الويب هوك (Base URLs & Webhook Endpoints)",
  "تتبع دورة الشحن والعمليات اللوجستية (Logistics & Delivery Lifecycle Tracking)",
  "التحقق من التوافقية الهيكلية للحزم (Schema Compatibility Verification)",
  "قواعد مطابقة ومصالحة السجلات (Record Reconciliation & De-duplication)",
  "إجراءات المعالجة التشغيلية عند الاستلام (Operational Ingestion Actions)",
  "التحقق من سلامة العمليات الحسابية والمالية (Financial & COD Balance Verification)",
  "تسجيل الأخطاء وتشخيص العمليات (System Diagnostics & Error Logging)",
];

const EXACT_MATCH_ITEMS = [
  "تعريف الاتصال وتبادل المعرفات (Connection Handshake & Handshake IDs)",
  "ربط الحسابات الشخصية وعزل الجلسات (User Account Association)",
  "المصادقة وتوثيق الهوية عبر OAuth 2.0 (OAuth 2.0 / PKCE Authentication)",
  "الصلاحيات ونطاق العمليات (OAuth Scopes & Permissions)",
  "تحديد وتوجيه الحساب المستهدف (Target User Resolution via Headers / Tokens)",
  "توقيع الرسائل والتحقق الأمني من الويب هوك (Webhook Signature - HMAC-SHA256)",
  "إدارة دورة حياة الرموز والاتصال (Token Lifecycle, Expiry & Refresh Rotation)",
  "مسارات واتجاهات تبادل البيانات المعتمدة (Bilateral Data Exchange Directions)",
  "عقود البيانات الموحدة لحمولات REST والـ Webhook (Standard Data Contracts)",
  "قواعد التحقق من صحة واكتمال البيانات (Data Validation & Required Schema)",
  "إدارة إصدارات البيانات والعقود والترتيب (Schema Versioning & Event Ordering)",
  "توحيد وتنسيق هياكل الحمولات (Unified Payload & Envelope Standards)",
  "دعم المزامنة الأولية والتاريخية (Initial Seeding & Historical Sync) (كتالوج فقط حالياً)",
  "دعم التحديثات الجزئية والكاملة (Full vs Delta Updates & Event Types)",
  "مواصفات نقاط النهاية المشتركة (Shared REST & Webhook Endpoint Specs)",
  "معايير بروتوكول HTTP والترويسات الإلزامية (HTTP Standards & Required Headers)",
  "منع تكرار العمليات واستقرار المعالجة (Idempotency Keys & Deduplication Logic)",
  "تأكيد استلام الحمولات ومعايير الردود الفورية (Immediate HTTP Acknowledgment 200/202)",
  "استجابات النجاح ورموز الأخطاء القياسية (Standard HTTP Success & Error Response Codes)",
  "سياسة إعادة المحاولة وفترات التراجع الزمني (Retry Policy & Exponential Backoff Timers)",
  "إدارة المهلات والأخطاء العابرة (Network Timeouts & Transient Error Handling)",
  "كشف ومنع حلقات الصدى التكرارية المتبادلة (Bilateral Echo Loop Prevention & Origin Tagging)",
  "إدارة وفض تعارض الحالات المتزامنة (Concurrency & Status Conflict Resolution)",
  "الاستعلام المتبادل عن حالة النقل والعمليات (Status Inquiry & Health Check Endpoints) (متطلب مستقبلي)",
  "التعافي بعد الانقطاع ومطابقة الفروقات (System Recovery & Discrepancy Reconciliation) (متطلب مستقبلي)",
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
  const editedKeysRef = useRef(new Set<string>());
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
        .limit(200);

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
      editedKeysRef.current.clear();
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
    editedKeysRef.current.add(key);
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
    if (!pendingRef.current.has(key)) return;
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
          <span>66 عنصرًا · 109 خانات نصية</span>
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
        description="23 عنصرًا · خانة واحدة لكل عنصر"
        items={OUR_ITEMS}
        sectionId="ours"
        fields={1}
        values={values}
        editedKeys={editedKeysRef.current}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="عناصر يعرفها التطبيق الآخر لكن لا يشترط التطابق"
        description="18 عنصرًا · خانتان لكل عنصر"
        items={NON_MATCHING_ITEMS}
        sectionId="non-matching"
        fields={2}
        values={values}
        editedKeys={editedKeysRef.current}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="عناصر التطابق الكامل"
        description="25 عنصرًا · خانتان لكل عنصر"
        items={EXACT_MATCH_ITEMS}
        sectionId="exact-match"
        fields={2}
        values={values}
        editedKeys={editedKeysRef.current}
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
  editedKeys,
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
  editedKeys: Set<string>;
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
            content: displayReferenceContent(
              values[entryKey(sectionId, itemIndex, "ours")],
              getDefaultReferenceContent(sectionId, itemIndex, "ours"),
              editedKeys.has(entryKey(sectionId, itemIndex, "ours")),
            ),
          };
          const otherEntry: ReferenceEntry = {
            section_id: sectionId,
            item_index: itemIndex,
            item_title: item,
            side: "other",
            content: displayReferenceContent(
              values[entryKey(sectionId, itemIndex, "other")],
              getDefaultReferenceContent(sectionId, itemIndex, "other"),
              editedKeys.has(entryKey(sectionId, itemIndex, "other")),
            ),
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
