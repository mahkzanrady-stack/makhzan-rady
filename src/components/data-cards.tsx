import { Children, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChevronDown, Filter, Search, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// بطاقات مخصصة للقوائم التي تحتاج ترتيبًا أكثر اختصارًا على الشاشات الصغيرة.

export function MobileCards({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3", className)}>{children}</div>;
}

export function CardItem({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const items = Children.toArray(children);
  const summary = items.slice(0, 3);
  const details = items.slice(3);
  return (
    <article className={cn("overflow-hidden rounded-3xl border border-border bg-card transition-all", open && "shadow-sm", className)}>
      <div className={cn("border-b border-border/60 p-5")}>
        <div className="grid grid-cols-2 items-start gap-x-3 gap-y-2 [&>*:first-child]:col-span-2">{summary}</div>
      </div>
      {open && details.length > 0 ? <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border/60 p-5 animate-in fade-in slide-in-from-top-2 duration-300 [&>*:has(button)]:col-span-2">{details}</div> : null}
      {details.length > 0 ? (
        <Button type="button" variant="ghost" className="h-11 w-full rounded-none text-xs text-muted-foreground hover:bg-muted" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? "إغلاق التفاصيل" : "عرض التفاصيل"}
          <span className="grid size-6 place-items-center rounded-full bg-muted"><ChevronDown className={cn("transition-transform duration-300", open && "rotate-180")} /></span>
        </Button>
      ) : null}
    </article>
  );
}

export function CardHead({ title, subtitle, trailing }: { title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <div className="min-w-0">
        <div className="truncate font-bold text-secondary">{title}</div>
        {subtitle != null && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {trailing != null && <div className="shrink-0">{trailing}</div>}
    </div>
  );
}

export function CardField({ label, children, className }: { label: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 text-sm", className)}>
      <span className="mb-0.5 block truncate text-[11px] text-muted-foreground">{label}</span>
      <span className="block min-w-0 truncate font-semibold text-secondary">{children}</span>
    </div>
  );
}

export function CardValues({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-3 gap-y-2">{children}</div>;
}

export function CardValue({ label, children }: { label: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0 border-e border-border/60 pe-2.5 last:border-0">
      <div className="truncate text-[11px] text-muted-foreground">{label}</div>
      <div className="truncate text-base font-extrabold text-primary">{children}</div>
    </div>
  );
}

/* ================= نظام الـAccordion الموحّد (نفس أسلوب صفحة المندوب) ================= */

export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
      <ChevronDown className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} />
    </span>
  );
}

export function StatusPill({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "success" | "danger" | "info" }) {
  const tones = {
    muted: "bg-muted text-muted-foreground",
    success: "bg-accent text-accent-foreground",
    danger: "bg-destructive/10 text-destructive",
    info: "bg-info-soft text-info",
  } as const;
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold", tones[tone])}>{children}</span>;
}

export function AccordionList({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-3", className)}>{children}</div>;
}

/** عنصر Accordion مستقل: ملخص في الحالة المغلقة، وتفاصيل كاملة عند الفتح */
export function AccordionCard({
  icon,
  title,
  subtitle,
  badge,
  value,
  children,
  actions,
  control,
  defaultOpen = false,
}: {
  control?: ReactNode;
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  value?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={cn("rounded-3xl border border-border bg-card transition-shadow", open && "shadow-sm")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 text-start"
      >
        {icon ? <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-accent text-primary">{icon}</span> : <span />}
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-bold text-secondary">{title}</span>
            {badge}
          </span>
          {subtitle != null && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{subtitle}</span>}
        </span>
        <span className="flex items-center gap-2">
          {value != null && <span className="hidden text-sm font-extrabold text-secondary min-[400px]:inline">{value}</span>}
          <Chevron open={open} />
        </span>
      </button>
      {value != null && !open && <div className="-mt-2 px-4 pb-3 text-sm font-extrabold text-secondary min-[400px]:hidden">{value}</div>}
      {control ? <div className="-mt-1 px-4 pb-3">{control}</div> : null}
      <Collapse open={open}>
        <div className="space-y-4 border-t border-border/60 px-4 py-4">
          {children}
          {actions ? <div className="flex flex-wrap gap-2 border-t border-border/60 pt-3">{actions}</div> : null}
        </div>
      </Collapse>
    </section>
  );
}

export function DetailGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-4", className)}>{children}</div>;
}

export function DetailBlock({ title, icon, children }: { title: ReactNode; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">{icon}{title}</div>
      {children}
    </div>
  );
}

/* ================= شريط البحث والفلتر ================= */

export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filterCount = 0,
  filtersOpen,
  onToggleFilters,
  children,
  resultCount,
  onClear,
}: {
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  filterCount?: number;
  filtersOpen?: boolean;
  onToggleFilters?: () => void;
  children?: ReactNode;
  resultCount?: number;
  onClear?: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-11 rounded-2xl bg-card pr-9" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} />
        </div>
        {onToggleFilters && (
          <Button
            type="button"
            variant={filterCount > 0 || filtersOpen ? "default" : "outline"}
            className="relative h-11 shrink-0 rounded-2xl px-3"
            aria-label="فلتر"
            aria-expanded={filtersOpen}
            onClick={onToggleFilters}
          >
            <Filter className="h-4 w-4" />
            <span className="hidden sm:inline">فلتر</span>
            {filterCount > 0 && <span className="grid size-5 place-items-center rounded-full bg-primary-foreground text-[11px] font-bold text-primary">{filterCount}</span>}
          </Button>
        )}
      </div>
      {onToggleFilters && (
        <Collapse open={!!filtersOpen}>
          <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
            {children}
            {(resultCount != null || onClear) && (
              <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
                {resultCount != null ? <span className="text-xs text-muted-foreground">النتائج: {resultCount}</span> : <span />}
                {onClear && <Button variant="outline" size="sm" onClick={onClear}>مسح الفلاتر</Button>}
              </div>
            )}
          </div>
        </Collapse>
      )}
    </div>
  );
}

export function EmptyState({ title, hint, icon }: { title: string; hint?: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-3xl border border-dashed border-border bg-card px-6 py-12 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">{icon ?? <SearchX className="size-5" />}</span>
      <p className="font-bold text-secondary">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}
