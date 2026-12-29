import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtEGP } from "@/lib/dafter";
import { getKassebniDataFn } from "@/lib/integrations/kassebni-data.functions";

export const Route = createFileRoute("/_authenticated/kassebni-data")({
  head: () => ({
    meta: [
      { title: "بيانات Kassebni | دفتر" },
      { name: "description", content: "عرض كامل لكل البيانات المستلمة من Kassebni: التجار، الأرصدة، العمولات، المخزون، وربط الطلبات." },
      { property: "og:title", content: "بيانات Kassebni | دفتر" },
      { property: "og:description", content: "عرض كامل لكل البيانات المستلمة من Kassebni: التجار، الأرصدة، العمولات، المخزون، وربط الطلبات." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: KassebniDataPage,
});

type Data = Awaited<ReturnType<typeof getKassebniDataFn>>;
type Row = Record<string, unknown>;
const numberFormat = new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
const fmtNumber = (value: unknown) => numberFormat.format(Number(value ?? 0));
const fmtDate = (value: unknown) => {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : dateFormat.format(date);
};
const text = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : String(value));
const money = (value: unknown) => fmtEGP(Number(value ?? 0));

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-border bg-card p-4 shadow-sm md:p-5"><h2 className="mb-4 text-lg font-bold">{title}</h2>{children}</section>;
}
function Empty() { return <p className="py-6 text-center text-sm text-muted-foreground">لا توجد بيانات مستلمة في هذا القسم بعد</p>; }
function Table({ headers, rows }: { headers: string[]; rows: React.ReactNode[][] }) {
  if (rows.length === 0) return <Empty />;
  return <div className="overflow-x-auto"><table className="w-full min-w-max text-right text-sm"><thead><tr className="border-b border-border bg-muted/50">{headers.map((header) => <th key={header} className="whitespace-nowrap px-3 py-2 font-semibold">{header}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index} className="border-b border-border/60 last:border-0">{row.map((cell, cellIndex) => <td key={cellIndex} className="whitespace-nowrap px-3 py-2 align-top tabular-nums">{cell}</td>)}</tr>)}</tbody></table></div>;
}
function CardStat({ label, value }: { label: string; value: number }) { return <div className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{fmtNumber(value)}</p></div>; }
function merchantName(merchants: Row[], id: unknown) { return text(merchants.find((merchant) => merchant["id"] === id)?.["name"] ?? id); }
function productName(items: Row[], id: unknown) { const item = items.find((row) => row["id"] === id); return item ? `${text(item["name"])} (${text(id)})` : text(id); }

function KassebniDataPage() {
  const fetchData = useServerFn(getKassebniDataFn);
  const query = useQuery({ queryKey: ["kassebni-data"], queryFn: () => fetchData() });
  const data = query.data as Data | undefined;
  const merchants = (data?.merchants ?? []) as Row[];
  const balances = (data?.balances ?? []) as Row[];
  const commissions = (data?.commissions ?? []) as Row[];
  const summaries = (data?.commissionSummary ?? []) as Row[];
  const inventoryBalances = (data?.inventoryBalances ?? []) as Row[];
  const inventoryLedger = (data?.inventoryLedger ?? []) as Row[];
  const assignments = (data?.assignments ?? []) as Row[];
  const inbox = (data?.inbox ?? []) as Row[];
  const outbox = (data?.outbox ?? []) as Row[];
  const installations = (data?.installations ?? []) as Row[];
  const products = (data?.products ?? []) as Row[];
  const variants = (data?.variants ?? []) as Row[];
  const orders = (data?.orders ?? []) as Row[];
  const balanceByMerchant = new Map(balances.map((balance) => [String(balance["merchant_id"]), balance]));
  const orderById = new Map(orders.map((order) => [String(order["id"]), order]));
  const syncRows = [...merchants].map((merchant) => {
    const balance = balanceByMerchant.get(String(merchant["id"]));
    return [text(merchant["name"]), text(merchant["code"]), text(merchant["phone"]), text(merchant["email"]), text(merchant["status"]), text(merchant["trader_external_id"]), merchant["beneficiary_id"] ? "مربوط" : "غير مربوط", money(balance?.["available"]), money(balance?.["reserved"]), money(balance?.["invested"]), money(balance?.["free_inventory_value"]), money(balance?.["realized_profit"]), money(balance?.["realized_loss"]), text(balance?.["currency"]), fmtDate(balance?.["as_of"]), fmtDate(merchant["updated_at"])];
  });
  const statusLabel = (value: unknown) => value === "accrued" ? "مستحقة" : value === "reversed" ? "معكوسة" : text(value);
  const eventStatus = (value: unknown) => value && typeof value === "object" ? JSON.stringify(value) : text(value);
  const installation = installations[0];

  if (query.isLoading) return <div dir="rtl" className="py-16 text-center text-muted-foreground">جارٍ تحميل بيانات Kassebni…</div>;
  if (query.isError || !data) return <div dir="rtl" className="space-y-4 py-10 text-center"><p className="text-destructive">تعذر تحميل بيانات Kassebni. حاول مرة أخرى.</p><Button onClick={() => void query.refetch()}>إعادة المحاولة</Button></div>;

  return <div dir="rtl" className="space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4"><div><h1 className="text-2xl font-bold">بيانات Kassebni</h1><p className="mt-1 text-sm text-muted-foreground">عرض البيانات المستلمة من Kassebni ومتابعة حالة الربط والمزامنة.</p></div><Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw className={`ml-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />تحديث</Button></header>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><CardStat label="التجار" value={merchants.length} /><CardStat label="الأرصدة المسجلة" value={balances.length} /><CardStat label="العمولات" value={commissions.length} /><CardStat label="الطلبات المربوطة" value={assignments.length} /></div>
    <Section title="حالة الربط"><div className="overflow-x-auto"><table className="w-full min-w-max text-right text-sm"><tbody><tr><td className="px-3 py-2 text-muted-foreground">الحالة</td><td className="px-3 py-2 font-semibold">{text(installation?.["status"] ?? "غير مثبت")}</td><td className="px-3 py-2 text-muted-foreground">البيئة</td><td className="px-3 py-2">{text(installation?.["environment"])}</td></tr><tr><td className="px-3 py-2 text-muted-foreground">رقم التثبيت</td><td className="px-3 py-2">{text(installation?.["installation_id"])}</td><td className="px-3 py-2 text-muted-foreground">آخر تحديث</td><td className="px-3 py-2">{fmtDate(installation?.["updated_at"])}</td></tr><tr><td className="px-3 py-2 text-muted-foreground">الصلاحيات</td><td colSpan={3} className="px-3 py-2">{Array.isArray(installation?.["scopes"]) ? (installation?.["scopes"] as string[]).join("، ") || "—" : "—"}</td></tr></tbody></table></div></Section>
    <Section title="التجار والأرصدة"><Table headers={["الاسم","الكود","الهاتف","البريد","الحالة","رقم التاجر الخارجي","ربط العميل","المتاح","المحجوز","المستثمر","المخزون الحر","الربح","الخسارة","العملة","تاريخ الرصيد","آخر تحديث"]} rows={syncRows} /></Section>
    <Section title="ملخص العمولات"><Table headers={["التاجر","المستحق","المعكوس","الصافي","عدد القيود"]} rows={summaries.map((row) => [merchantName(merchants, row["merchant_id"]), money(row["accrued_total"]), money(row["reversed_total"]), money(row["net_commission"]), fmtNumber(row["entries_count"])])} /></Section>
    <Section title="سجل العمولات"><Table headers={["رقم العمولة الخارجي","التاجر","رقم الطلب","القيمة","العملة","الحالة","تاريخ الحدوث","تاريخ العكس","آخر تحديث"]} rows={commissions.map((row) => [text(row["external_fee_id"]), merchantName(merchants, row["merchant_id"]), text(row["order_id"]), money(row["amount"]), text(row["currency"]), statusLabel(row["status"]), fmtDate(row["occurred_at"]), fmtDate(row["reversed_at"]), fmtDate(row["updated_at"])])} /></Section>
    <Section title="مخزون التجار — الأرصدة الحالية"><Table headers={["التاجر","المنتج","المتغير","المكان","الرصيد المتبقي","البيئة"]} rows={inventoryBalances.map((row) => [merchantName(merchants, row["merchant_id"]), productName(products, row["product_id"]), row["variant_id"] ? productName(variants, row["variant_id"]) : "—", row["location_code"] === "warehouse" ? "المخزن" : "عهدة المندوب", fmtNumber(row["remaining_qty"]), text(row["environment"])])} /></Section>
    <Section title="مخزون التجار — سجل الحركات"><Table headers={["التاريخ","التاجر","المنتج","المتغير","المكان","نوع الحركة","الكمية","تكلفة الوحدة","الطلب المرجعي","مفتاح منع التكرار"]} rows={inventoryLedger.map((row) => [fmtDate(row["occurred_at"]), merchantName(merchants, row["merchant_id"]), productName(products, row["product_id"]), row["variant_id"] ? productName(variants, row["variant_id"]) : "—", row["location_code"] === "warehouse" ? "المخزن" : "عهدة المندوب", text(row["event_type"]), fmtNumber(row["delta_qty"]), money(row["unit_cost"]), text(row["reference_order_id"]), text(row["idempotency_key"])])} /></Section>
    <Section title="الطلبات المربوطة بالتجار"><Table headers={["رقم الطلب في Dafter","رقم الطلب في Modrator","التاجر","حالة الطلب","حالة المرتجع","الإجمالي","تكلفة الشحن","البيئة","تاريخ الربط"]} rows={assignments.map((row) => { const order = orderById.get(String(row["order_id"])); return [text(row["order_id"]), text(order?.["modrator_order_id"]), merchantName(merchants, row["merchant_id"]), text(order?.["status"]), text(order?.["return_state"]), money(order?.["total_amount"]), money(order?.["shipping_cost"]), text(row["environment"]), fmtDate(row["assigned_at"])]; })} /></Section>
    <Section title="سجل الاستقبال — Kassebni"><Table headers={["نوع الحدث","الحالة والتفاصيل","رقم الطلب","البيئة","مفتاح الحدث","التاريخ"]} rows={inbox.map((row) => [text(row["event_type"]), eventStatus(row["result"]), text(row["order_id"]), text(row["environment"]), text(row["event_key"]), fmtDate(row["created_at"])])} /></Section>
    <Section title="سجل الإرسال — Kassebni"><Table headers={["نوع الحدث","الحالة","المحاولات","آخر خطأ","تاريخ التسليم","المحاولة القادمة","المعرّف المرتبط","التاريخ"]} rows={outbox.map((row) => [text(row["event_type"]), text(row["status"]), fmtNumber(row["attempts"]), text(row["last_error"]), fmtDate(row["delivered_at"]), fmtDate(row["next_attempt_at"]), text(row["aggregate_id"]), fmtDate(row["updated_at"])])} /></Section>
  </div>;
}
