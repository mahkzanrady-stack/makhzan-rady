import { createFileRoute, redirect } from "@tanstack/react-router";
import { ArrowDownUp, ChevronDown, ClipboardCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import {
  ENTITY_CATALOG_ITEMS,
  EXACT_MATCH_ITEMS,
  NON_MATCHING_ITEMS,
  OUR_ITEMS,
  READINESS_OPTIONS,
  type ReadinessStatus,
} from "@/lib/data-transfer-reference-structure";
import {
  displayReferenceContent,
  getDefaultReferenceContent,
} from "@/lib/data-transfer-reference-defaults";

type ReferenceEntry = {
  section_id: string;
  item_index: number;
  item_title: string;
  side: "ours" | "other" | "external" | "readiness";
  content: string;
};

function readinessKey(sectionId: string, itemIndex: number) {
  return `${sectionId}:${itemIndex}`;
}

type StoredReferenceEntry = ReferenceEntry & { updated_at: string };

function entryKey(sectionId: string, itemIndex: number, side: ReferenceEntry["side"]) {
  return `${sectionId}:${itemIndex}:${side}`;
}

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
  const itemCount =
    OUR_ITEMS.length +
    NON_MATCHING_ITEMS.length +
    EXACT_MATCH_ITEMS.length +
    ENTITY_CATALOG_ITEMS.length;
  const [values, setValues] = useState<Record<string, string>>({});
  const [readiness, setReadiness] = useState<Record<string, ReadinessStatus | undefined>>({});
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
        .limit(500);

      if (!active) return;
      if (error) {
        setLoadError("تعذر تحميل النصوص المحفوظة. أعد المحاولة قبل بدء التحرير.");
        setSaveState("error");
        setLoaded(false);
        return;
      }

      const nextValues: Record<string, string> = {};
      const nextReadiness: Record<string, ReadinessStatus | undefined> = {};
      for (const row of (data ?? []) as StoredReferenceEntry[]) {
        if (row.side === "readiness") {
          if (READINESS_OPTIONS.some((option) => option.value === row.content)) {
            nextReadiness[readinessKey(row.section_id, row.item_index)] =
              row.content as ReadinessStatus;
          }
        } else {
          nextValues[entryKey(row.section_id, row.item_index, row.side)] = row.content;
        }
      }
      setValues(nextValues);
      setReadiness(nextReadiness);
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
    if (entry.side === "readiness") {
      setReadiness((current) => ({
        ...current,
        [readinessKey(entry.section_id, entry.item_index)]: entry.content as ReadinessStatus,
      }));
    } else {
      setValues((current) => ({ ...current, [key]: entry.content }));
    }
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
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
          <ClipboardCheck className="h-4 w-4 shrink-0 text-primary" />
          <span>
            الأقسام: 4 · العناصر: {itemCount} · الخانات النصية: {itemCount * 3} · حالات التقييم:{" "}
            {itemCount} · الإجمالي: {itemCount * 4}
          </span>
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
        description="23 عنصرًا · 3 خانات نصية وحالة تقييم لكل عنصر"
        items={OUR_ITEMS}
        sectionId="ours"
        values={values}
        readiness={readiness}
        editedKeys={editedKeysRef.current}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="عناصر يعرفها التطبيق الآخر لكن لا يشترط التطابق"
        description="18 عنصرًا · 3 خانات نصية وحالة تقييم لكل عنصر"
        items={NON_MATCHING_ITEMS}
        sectionId="non-matching"
        values={values}
        readiness={readiness}
        editedKeys={editedKeysRef.current}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="عناصر التطابق الكامل"
        description="25 عنصرًا · 3 خانات نصية وحالة تقييم لكل عنصر"
        items={EXACT_MATCH_ITEMS}
        sectionId="exact-match"
        values={values}
        readiness={readiness}
        editedKeys={editedKeysRef.current}
        loaded={loaded}
        onEdit={handleEdit}
        onBlur={handleBlur}
      />
      <ReferenceSection
        title="كتالوج كيانات النقل وحقول كل كيان"
        description="عنصران · 3 خانات نصية وحالة تقييم لكل عنصر"
        items={ENTITY_CATALOG_ITEMS}
        sectionId="entity-catalog"
        displayStart={67}
        values={values}
        readiness={readiness}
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
  displayStart = 1,
  values,
  readiness,
  editedKeys,
  loaded,
  onEdit,
  onBlur,
}: {
  title: string;
  description: string;
  items: string[];
  sectionId: string;
  displayStart?: number;
  values: Record<string, string>;
  readiness: Record<string, ReadinessStatus | undefined>;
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
          const itemIndex = displayStart + index;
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
            ...oursEntry,
            side: "other",
            content: displayReferenceContent(
              values[entryKey(sectionId, itemIndex, "other")],
              getDefaultReferenceContent(sectionId, itemIndex, "other"),
              editedKeys.has(entryKey(sectionId, itemIndex, "other")),
            ),
          };
          const externalEntry: ReferenceEntry = {
            ...oursEntry,
            side: "external",
            content: displayReferenceContent(
              values[entryKey(sectionId, itemIndex, "external")],
              undefined,
              editedKeys.has(entryKey(sectionId, itemIndex, "external")),
            ),
          };
          const readinessEntry: ReferenceEntry = {
            ...oursEntry,
            side: "readiness",
            content: readiness[readinessKey(sectionId, itemIndex)] ?? "",
          };

          return (
            <Card key={`${sectionId}-${itemIndex}`} className="overflow-hidden p-0">
              <Collapsible defaultOpen={false}>
                <div className="flex items-center gap-2 p-3 transition-colors hover:bg-muted/40 md:p-4">
                  <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center justify-between gap-2 text-right">
                    <span className="flex min-w-0 items-start gap-2 text-sm font-semibold leading-5 md:text-base">
                      <span
                        className="grid h-7 min-w-7 shrink-0 place-items-center rounded-full bg-primary/10 px-2 text-xs font-bold tabular-nums text-primary"
                        aria-label={`رقم العنصر ${itemIndex}`}
                      >
                        {itemIndex}
                      </span>
                      <span>{item}</span>
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
                  </CollapsibleTrigger>
                  <Select
                    value={readinessEntry.content || "unset"}
                    disabled={!loaded}
                    onValueChange={(value) =>
                      onEdit({
                        ...readinessEntry,
                        content: value === "unset" ? "" : value,
                      })
                    }
                  >
                    <SelectTrigger
                      id={`${sectionId}-${itemIndex}-readiness`}
                      aria-label={`تقييم الجاهزية — العنصر ${itemIndex}: ${item}`}
                      className="h-8 w-28 shrink-0 px-2 text-xs md:w-32"
                    >
                      <SelectValue placeholder="غير محدد" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unset">غير محدد</SelectItem>
                      {READINESS_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <CollapsibleContent>
                  <CardContent className="space-y-4 border-t p-4 md:p-5">
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="space-y-2">
                        <label
                          htmlFor={`${sectionId}-${itemIndex}-ours`}
                          className="text-xs font-semibold text-primary"
                        >
                          تطبيقنا
                        </label>
                        <Textarea
                          id={`${sectionId}-${itemIndex}-ours`}
                          value={oursEntry.content}
                          disabled={!loaded}
                          onChange={(event) =>
                            onEdit({ ...oursEntry, content: event.target.value })
                          }
                          onBlur={(event) => onBlur({ ...oursEntry, content: event.target.value })}
                          aria-label={`تطبيقنا — العنصر ${itemIndex}: ${item}`}
                          rows={3}
                          className="min-h-24 resize-y border-primary/20 focus-visible:ring-primary/30"
                        />
                      </div>
                      <div className="space-y-2">
                        <label
                          htmlFor={`${sectionId}-${itemIndex}-other`}
                          className="text-xs font-semibold text-teal-700 dark:text-teal-300"
                        >
                          تطبيق الطرف الثاني
                        </label>
                        <Textarea
                          id={`${sectionId}-${itemIndex}-other`}
                          value={otherEntry.content}
                          disabled={!loaded}
                          onChange={(event) =>
                            onEdit({ ...otherEntry, content: event.target.value })
                          }
                          onBlur={(event) => onBlur({ ...otherEntry, content: event.target.value })}
                          aria-label={`تطبيق الطرف الثاني — العنصر ${itemIndex}: ${item}`}
                          rows={3}
                          className="min-h-24 resize-y border-teal-600/20 focus-visible:ring-teal-600/30"
                        />
                      </div>
                      <div className="space-y-2">
                        <label
                          htmlFor={`${sectionId}-${itemIndex}-external`}
                          className="text-xs font-semibold text-amber-700 dark:text-amber-300"
                        >
                          نحتاج معلومات من الخارج
                        </label>
                        <Textarea
                          id={`${sectionId}-${itemIndex}-external`}
                          value={externalEntry.content}
                          disabled={!loaded}
                          onChange={(event) =>
                            onEdit({ ...externalEntry, content: event.target.value })
                          }
                          onBlur={(event) =>
                            onBlur({ ...externalEntry, content: event.target.value })
                          }
                          aria-label={`نحتاج معلومات من الخارج — العنصر ${itemIndex}: ${item}`}
                          rows={3}
                          className="min-h-24 resize-y border-amber-600/20 focus-visible:ring-amber-600/30"
                        />
                      </div>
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
