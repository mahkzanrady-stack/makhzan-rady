import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { DeliveryStats } from "@/components/delivery-stats";
import { fmtEGP, periodStart, PERIOD_LABELS, type Period } from "@/lib/dafter";
import { syncAllIntegrationsFn } from "@/lib/integrations/kassebni-data.functions";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "نظرة عامة | dafter" },
      { name: "description", content: "الخزينة والمخزون وقيمة البضاعة والمبيعات والمشتريات وحساب الناس والربح." },
      { property: "og:title", content: "نظرة عامة | dafter" },
      { property: "og:description", content: "الخزينة والمخزون وقيمة البضاعة والمبيعات والمشتريات وحساب الناس والربح." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OverviewPage,
});

type OperationRow = {
  id: string;
  type:
    | "sale"
    | "purchase"
    | "sale_return"
    | "purchase_return"
    | "customer_payment"
    | "supplier_payment"
    | "expense"
    | "other_income"
    | "money_in"
    | "stock_adjustment"
    | "damage"
    | "opening_balance";
  status: "active" | "cancelled" | "reversal";
  total_amount: number;
  paid_amount: number;
  remaining_amount: number | null;
  cost_amount: number;
  reference: string | null;
  occurred_at: string;
};

type CashEffect = { amount_delta: number; occurred_at: string };
type PartyEffect = { operation_id: string; kind: "customer_receivable" | "supplier_payable" | "advance_receivable"; amount_delta: number };
type StockValueRow = {
  product_id: string;
  name: string;
  total_qty: number;
  stock_value: number;
  is_negative: boolean;
  negative_deviation_value: number;
  purchase_price: number | null;
  warehouse_qty: number | null;
  custody_qty: number | null;
};
type LegacyMoney = { direction: "in" | "out"; amount: number; occurred_at: string };
type LegacyGoods = {
  direction: "in" | "out";
  amount: number;
  paid_amount: number;
  payment_type: "cash" | "credit" | "partial";
  product_id: string | null;
  quantity: number | null;
  occurred_at: string;
};

type Tone = "in" | "out" | undefined;

type DistKey = "grossProfit" | "moneyIn" | "otherIncome" | "salf" | "otherExpenses" | "damage" | "residual";
type DistRow = { label: string; value: number; tone?: "in" | "out"; note?: string };

const fmtQty = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n);

function SummaryCard({
  title,
  hint,
  rows,
}: {
  title: string;
  hint?: string;
  rows: { label: string; value: number; tone?: Tone; emphasize?: boolean; qty?: boolean }[];
}) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <p className="text-sm font-semibold text-muted-foreground">{title}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      <div className="mt-3 space-y-2.5">
        {rows.map((r) => (
          <div
            key={r.label}
            className={`flex items-center justify-between gap-3 ${r.emphasize ? "border-t pt-2.5" : ""}`}
          >
            <span className={`text-sm ${r.emphasize ? "font-medium text-foreground" : "text-muted-foreground"}`}>
              {r.label}
            </span>
            <span
              className={
                r.emphasize
                  ? "text-base font-bold"
                  : r.tone === "in"
                    ? "text-sm font-semibold text-primary"
                    : r.tone === "out"
                      ? "text-sm font-semibold text-destructive"
                      : "text-sm font-semibold"
              }
            >
              {r.qty ? fmtQty(r.value) : fmtEGP(r.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// رصيد البضاعة الآن — تفصيل لكل منتج من المصدر الموحد product_stock_value (بدون أي إعادة حساب للقيمة)
function StockBreakdown({ rows, totalQty, totalValue }: { rows: StockValueRow[]; totalQty: number; totalValue: number }) {
  const list = rows
    .filter((r) => Number(r.total_qty || 0) !== 0 || Number(r.stock_value || 0) !== 0)
    .sort((a, b) => Number(b.stock_value || 0) - Number(a.stock_value || 0));
  return (
    <section className="rounded-3xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-4">
        <div>
          <h3 className="text-base font-bold">رصيد البضاعة الآن</h3>
          <p className="text-xs text-muted-foreground">مخزن + عهدة المناديب · الكمية × سعر الشراء الحالي</p>
        </div>
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">{fmtQty(list.length)} منتج</span>
      </div>
      {list.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">لا توجد بضاعة حاليًا</p>
      ) : (
        <ul className="max-h-[26rem] divide-y divide-border/60 overflow-auto">
          {list.map((r) => {
            const qty = Number(r.total_qty || 0);
            return (
              <li key={r.product_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-secondary">{r.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    سعر القطعة: {fmtEGP(Number(r.purchase_price || 0))} · مخزن {fmtQty(Number(r.warehouse_qty || 0))} · عهدة {fmtQty(Number(r.custody_qty || 0))}
                  </p>
                </div>
                <div className="text-end">
                  <p className={qty < 0 ? "text-sm font-extrabold text-destructive" : "text-sm font-extrabold text-secondary"}>{fmtQty(qty)} قطعة</p>
                  <p className="text-xs font-semibold text-primary">{fmtEGP(Number(r.stock_value || 0))}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-3 rounded-b-3xl border-t border-border/60 bg-accent/60 px-5 py-4">
        <div>
          <p className="text-xs text-muted-foreground">إجمالي عدد القطع</p>
          <p className="text-lg font-extrabold text-secondary">{fmtQty(totalQty)}</p>
        </div>
        <div className="text-end">
          <p className="text-xs text-muted-foreground">إجمالي قيمة البضاعة</p>
          <p className="text-lg font-extrabold text-primary">{fmtEGP(totalValue)}</p>
        </div>
      </div>
    </section>
  );
}

function OverviewPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<Period>("all");
  const [syncingIntegrations, setSyncingIntegrations] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [distDetail, setDistDetail] = useState<{ title: string; rows: DistRow[] } | null>(null);

  const { data: settings } = useQuery({
    queryKey: ["user_settings", user.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_settings")
        .select("opening_balance")
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      return data ?? { opening_balance: 0 };
    },
  });

  // ===== النظام الموحّد =====
  const { data: operations } = useQuery({
    queryKey: ["operations", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("operations")
        .select("id, type, status, total_amount, paid_amount, remaining_amount, cost_amount, reference, occurred_at")
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as OperationRow[];
    },
  });

  const { data: cashEffects } = useQuery({
    queryKey: ["cash_effects", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cash_effects")
        .select("amount_delta, occurred_at")
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as CashEffect[];
    },
  });

  const { data: shippingCosts } = useQuery({
    queryKey: ["shipping_costs", "overview"],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).from("shipping_costs").select("normal_shipping, sender_shipping, occurred_at").limit(20000);
      if (error) throw error;
      return (data ?? []) as { normal_shipping: number; sender_shipping: number; occurred_at: string }[];
    },
  });

  const { data: partyEffects } = useQuery({
    queryKey: ["party_effects", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("party_effects")
        .select("operation_id, kind, amount_delta")
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as PartyEffect[];
    },
  });

  const { data: stockRows } = useQuery({
    queryKey: ["product_stock_value"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("product_stock_value")
        .select("product_id, name, total_qty, stock_value, is_negative, negative_deviation_value, purchase_price, warehouse_qty, custody_qty")
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as StockValueRow[];
    },
  });

  const { data: agentBalances } = useQuery({
    queryKey: ["agent_balances", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_balances").select("agent_id, balance").limit(5000);
      if (error) throw error;
      return (data ?? []) as { agent_id: string; balance: number }[];
    },
  });

  // ===== الحركة القديمة (تاريخية — قراءة فقط) =====
  const { data: legacyMoney } = useQuery({
    queryKey: ["money_transactions", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("money_transactions")
        .select("direction, amount, occurred_at")
        .is("deleted_at", null)
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as LegacyMoney[];
    },
  });

  const { data: legacyGoods } = useQuery({
    queryKey: ["goods_transactions", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("goods_transactions")
        .select("direction, amount, paid_amount, payment_type, product_id, quantity, occurred_at")
        .is("deleted_at", null)
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as LegacyGoods[];
    },
  });

  const opening = Number(settings?.opening_balance ?? 0);

  const s = useMemo(() => {
    const from = periodStart(period);
    const inRange = (d: string) => !from || new Date(d) >= from;

    const ops = operations ?? [];
    // العمليات الفعّالة فقط: الملغاة والعكسية لا تُحسب كحركة
    const active = ops.filter((o) => o.status === "active");
    const activeInPeriod = active.filter((o) => inRange(o.occurred_at));
    const byType = (t: OperationRow["type"]) => activeInPeriod.filter((o) => o.type === t);
    const sumTotal = (t: OperationRow["type"]) =>
      byType(t).reduce((acc, o) => acc + Number(o.total_amount || 0), 0);

    const sales = sumTotal("sale") - sumTotal("sale_return");
    const purchases = sumTotal("purchase") - sumTotal("purchase_return");
    const collections = sumTotal("customer_payment");
    const supplierPayments = sumTotal("supplier_payment");
    const expenses = sumTotal("expense");
    const otherIncome = sumTotal("other_income");
    // أموال داخلة: تصنيف مستقل — خارج المبيعات والتحصيلات والربح
    const moneyIn = sumTotal("money_in");
    // سداد السلفة ليس إيرادًا: يخفض «ما لنا» فقط — يُستبعد من الأموال الداخلة في حالة المشروع
    const advanceOpIds = new Set(
      (partyEffects ?? []).filter((r) => r.kind === "advance_receivable").map((r) => r.operation_id),
    );
    const moneyInAll = active
      .filter((o) => o.type === "money_in" && !advanceOpIds.has(o.id))
      .reduce((acc, o) => acc + Number(o.total_amount || 0), 0);

    // الربح من الأسعار والتكاليف المحفوظة داخل العملية نفسها
    const profitOf = (t: OperationRow["type"], sign: number) =>
      byType(t).reduce(
        (acc, o) => acc + sign * (Number(o.total_amount || 0) - Number(o.cost_amount || 0)),
        0,
      );
    const grossProfit = profitOf("sale", 1) + profitOf("sale_return", -1);
    const damageCost = byType("damage").reduce((acc, o) => acc + Number(o.cost_amount || 0), 0);
    const damageCostAll = active
      .filter((o) => o.type === "damage")
      .reduce((acc, o) => acc + Number(o.cost_amount || 0), 0);

    // كل الوقت — لتوزيع حالة المشروع (الفرق عن رصيد أول المدة)
    const grossProfitAll = active.reduce(
      (acc, o) =>
        acc +
        (o.type === "sale"
          ? Number(o.total_amount || 0) - Number(o.cost_amount || 0)
          : o.type === "sale_return"
            ? -(Number(o.total_amount || 0) - Number(o.cost_amount || 0))
            : 0),
      0,
    );
    const expensesAll = active
      .filter((o) => o.type === "expense")
      .reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    const otherIncomeAll = active
      .filter((o) => o.type === "other_income")
      .reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    const salfOut = active
      .filter((o) => o.type === "expense" && (o.reference ?? "").includes("سلف"))
      .reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    // تكاليف الشحن من دفتر المناديب: العادي وشحن على الراسل منفصلين
    const shipInPeriod = (shippingCosts ?? []).filter((r) => inRange(r.occurred_at));
    const normalShipping = shipInPeriod.reduce((a, r) => a + Number(r.normal_shipping || 0), 0);
    const senderShipping = shipInPeriod.reduce((a, r) => a + Number(r.sender_shipping || 0), 0);
    const netProfit = grossProfit - expenses + otherIncome - damageCost - normalShipping - senderShipping;
    // كل الوقت — لحالة المشروع: الشحن من نفس المصدر الوحيد (القيود الفعّالة فقط، المستبدلة مستبعدة)
    const normalShippingAll = (shippingCosts ?? []).reduce((a, r) => a + Number(r.normal_shipping || 0), 0);
    const senderShippingAll = (shippingCosts ?? []).reduce((a, r) => a + Number(r.sender_shipping || 0), 0);
    const netSalesProfitAll = grossProfitAll - normalShippingAll - senderShippingAll;

    // الخزينة: أثر العمليات الجديدة (سجلات العكس تُصفّر الملغاة تلقائيًا)
    const newCashAll = (cashEffects ?? []).reduce((acc, r) => acc + Number(r.amount_delta || 0), 0);
    const newCashPeriod = (cashEffects ?? [])
      .filter((r) => inRange(r.occurred_at))
      .reduce((acc, r) => acc + Number(r.amount_delta || 0), 0);

    // الخزينة: الحركة القديمة (تاريخ فقط، بلا أي علاقة بالعمليات الجديدة)
    const lm = legacyMoney ?? [];
    const lg = legacyGoods ?? [];
    const legacyMoneyIn = lm.filter((r) => r.direction === "in").reduce((a, r) => a + Number(r.amount || 0), 0);
    const legacyMoneyOut = lm.filter((r) => r.direction === "out").reduce((a, r) => a + Number(r.amount || 0), 0);
    const legacyGoodsCashIn = lg
      .filter((r) => r.direction === "out")
      .reduce((a, r) => a + Number(r.paid_amount || 0), 0);
    const legacyGoodsCashOut = lg
      .filter((r) => r.direction === "in")
      .reduce((a, r) => a + Number(r.paid_amount || 0), 0);
    const legacyCashNet = legacyMoneyIn - legacyMoneyOut + legacyGoodsCashIn - legacyGoodsCashOut;

    // حساب الناس: الجديد من party_effects، والقديم من المتبقي في الحركة القديمة
    const newReceivable = (partyEffects ?? [])
      .filter((r) => r.kind === "customer_receivable")
      .reduce((a, r) => a + Number(r.amount_delta || 0), 0);
    const advancesReceivable = (partyEffects ?? [])
      .filter((r) => r.kind === "advance_receivable")
      .reduce((a, r) => a + Number(r.amount_delta || 0), 0);
    const newPayable = (partyEffects ?? [])
      .filter((r) => r.kind === "supplier_payable")
      .reduce((a, r) => a + Number(r.amount_delta || 0), 0);
    const legacyReceivable = lg
      .filter((r) => r.direction === "out" && r.payment_type !== "cash")
      .reduce((a, r) => a + Math.max(0, Number(r.amount || 0) - Number(r.paid_amount || 0)), 0);
    const legacyPayable = lg
      .filter((r) => r.direction === "in" && r.payment_type !== "cash")
      .reduce((a, r) => a + Math.max(0, Number(r.amount || 0) - Number(r.paid_amount || 0)), 0);

    // المخزون: المصدر الموحد product_stock_value (مخزن + عهدة، max(qty,0) × سعر الشراء الحالي)
    let stockQty = 0;
    let stockValue = 0;
    const negativeInventory: StockValueRow[] = [];
    for (const r of stockRows ?? []) {
      stockQty += Number(r.total_qty || 0);
      stockValue += Number(r.stock_value || 0);
      if (r.is_negative) negativeInventory.push(r);
    }
    // مديونية المناديب: الرصيد الموجب أصل (المندوب مدين للمشروع) والسالب التزام (المشروع مدين للمندوب)
    const agentsReceivable = (agentBalances ?? []).reduce(
      (a, r) => a + Math.max(0, Number(r.balance || 0)),
      0,
    );
    const agentsPayable = (agentBalances ?? []).reduce(
      (a, r) => a + Math.max(0, -Number(r.balance || 0)),
      0,
    );

    // عرض فقط: السلف مسجلة كعمليات «expense» بمرجع «سلف» — تُفصل عن المصروفات في العرض (نفس قاعدة salfOut)
    const salfPeriod = byType("expense")
      .filter((o) => (o.reference ?? "").includes("سلف"))
      .reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    // تفصيل البضاعة من نفس المصدر product_stock_value: عهدة = max(كمية العهدة,0) × سعر الشراء الحالي، والمخزن = الباقي
    let custodyValue = 0;
    let custodyQty = 0;
    for (const r of stockRows ?? []) {
      const cq = Math.max(0, Number(r.custody_qty || 0));
      custodyQty += cq;
      custodyValue += Math.min(Number(r.stock_value || 0), cq * Number(r.purchase_price || 0));
    }
    const warehouseValue = stockValue - custodyValue;

    return {
      salfPeriod,
      custodyValue,
      custodyQty,
      warehouseValue,
      sales,
      purchases,
      collections,
      supplierPayments,
      expenses,
      otherIncome,
      grossProfit,
      netProfit,
      normalShipping,
      senderShipping,
      damageCostAll,
      grossProfitAll,
      normalShippingAll,
      senderShippingAll,
      netSalesProfitAll,
      expensesAll,
      otherIncomeAll,
      moneyIn,
      moneyInAll,
      salfOut,
      newCashAll,
      newCashPeriod,
      legacyCashNet,
      receivable: newReceivable + legacyReceivable,
      advancesReceivable,
      payable: newPayable + legacyPayable,
      stockQty,
      stockValue,
      negativeInventory,
      agentsReceivable,
      agentsPayable,
      opsCount: activeInPeriod.length,
      cancelledCount: ops.filter((o) => o.status === "cancelled").length,
    };
  }, [operations, cashEffects, partyEffects, stockRows, agentBalances, legacyMoney, legacyGoods, period, shippingCosts]);

  const currentBalance = opening + s.legacyCashNet + s.newCashAll;
  // قيمة المشروع = الأصول الحالية − الالتزامات الحالية (التالف خارج المخزون أصلًا فلا يُطرح مرة ثانية)
  const projectBalance =
    s.stockValue + currentBalance + s.receivable + s.advancesReceivable + s.agentsReceivable - s.payable - s.agentsPayable;

  // حالة المشروع: الفرق بين رصيد أول المدة ورصيد المشروع حالياً
  const projectChange = projectBalance - opening;
  const otherExpenses = s.expensesAll - s.salfOut;
  const changeResidual =
    projectChange - (s.netSalesProfitAll + s.otherIncomeAll + s.moneyInAll - otherExpenses - s.damageCostAll);

  async function saveOpening() {
    const value = Number(draft);
    if (Number.isNaN(value)) {
      toast.error("اكتب رقم صحيح");
      return;
    }
    setSaving(true);
    const { error } = await supabase
      .from("user_settings")
      .upsert({ user_id: user.id, opening_balance: value }, { onConflict: "user_id" });
    setSaving(false);
    if (error) {
      toast.error(`حصلت مشكلة أثناء الحفظ: ${error.message}`);
      return;
    }
    toast.success("اتحدّث رصيد أول المدة");
    setEditing(false);
    await queryClient.invalidateQueries({ queryKey: ["user_settings", user.id] });
  }

  const fmtDate = (d: string) =>
    new Date(d).toLocaleDateString("ar-EG", { day: "numeric", month: "long", year: "numeric" });

  function openDistDetail(key: DistKey) {
    const activeOps = (operations ?? []).filter((o) => o.status === "active");
    if (key === "grossProfit") {
      setDistDetail({
        title: "تفاصيل أرباح البيع (صافي بعد الشحن)",
        rows: [
          ...activeOps
            .filter((o) => o.type === "sale" || o.type === "sale_return")
            .map((o) => {
              const profit = Number(o.total_amount || 0) - Number(o.cost_amount || 0);
              return {
                label: `${o.type === "sale" ? "بيع" : "مرتجع بيع"} — ${fmtDate(o.occurred_at)}`,
                value: o.type === "sale" ? profit : -profit,
                tone: o.type === "sale" ? ("in" as const) : ("out" as const),
                note: `إجمالي ${fmtEGP(Number(o.total_amount || 0))} — تكلفة ${fmtEGP(Number(o.cost_amount || 0))}`,
              };
            }),
          { label: "ربح البيع (قبل الشحن)", value: s.grossProfitAll },
          { label: "الشحن العادي", value: -s.normalShippingAll, tone: "out" as const },
          { label: "شحن على الراسل", value: -s.senderShippingAll, tone: "out" as const },
          { label: "صافي أرباح البيع", value: s.netSalesProfitAll },
        ],
      });
    } else if (key === "moneyIn") {
      setDistDetail({
        title: "تفاصيل الأموال الداخلة",
        rows: activeOps
          .filter((o) => o.type === "money_in")
          .map((o) => ({
            label: `${o.reference ?? "أموال داخلة"} — ${fmtDate(o.occurred_at)}`,
            value: Number(o.total_amount || 0),
            tone: "in" as const,
          })),
      });
    } else if (key === "otherIncome") {
      setDistDetail({
        title: "تفاصيل الإيرادات الأخرى",
        rows: activeOps
          .filter((o) => o.type === "other_income")
          .map((o) => ({
            label: `إيراد آخر — ${fmtDate(o.occurred_at)}`,
            value: Number(o.total_amount || 0),
            tone: "in" as const,
          })),
      });
    } else if (key === "salf") {
      setDistDetail({
        title: "تفاصيل السلف",
        rows: [
          ...activeOps
            .filter((o) => o.type === "expense" && (o.reference ?? "").includes("سلف"))
            .map((o) => ({
              label: `سلفة مدفوعة — ${fmtDate(o.occurred_at)}`,
              value: Number(o.total_amount || 0),
              tone: "in" as const,
            })),
          ...activeOps
            .filter((o) => o.type === "money_in" && (partyEffects ?? []).some((r) => r.operation_id === o.id && r.kind === "advance_receivable"))
            .map((o) => ({
              label: `سداد سلفة — ${fmtDate(o.occurred_at)}`,
              value: -Number(o.total_amount || 0),
              tone: "out" as const,
            })),
          { label: "المتبقي لنا من السلف", value: s.advancesReceivable, note: "خارج حساب الربح والخسارة" },
        ],
      });
    } else if (key === "otherExpenses") {
      setDistDetail({
        title: "تفاصيل اموال خارجه أخرى",
        rows: activeOps
          .filter((o) => o.type === "expense" && !(o.reference ?? "").includes("سلف"))
          .map((o) => ({
            label: `${o.reference || "اموال خارجه"} — ${fmtDate(o.occurred_at)}`,
            value: -Number(o.total_amount || 0),
            tone: "out" as const,
          })),
      });
    } else if (key === "damage") {
      setDistDetail({
        title: "تفاصيل بضاعة التالف",
        rows: activeOps
          .filter((o) => o.type === "damage")
          .map((o) => ({
            label: `تالف — ${fmtDate(o.occurred_at)}`,
            value: -Number(o.cost_amount || 0),
            tone: "out" as const,
          })),
      });
    } else {
      setDistDetail({
        title: "تفاصيل الفروق الأخرى",
        rows: [
          {
            label: "قيمة البضاعة الموجودة حاليًا (مخزن + مناديب)",
            value: s.stockValue,
            note: "max(الكمية, 0) × سعر الشراء الحالي",
          },
          {
            label: "اللي على المناديب",
            value: s.agentsReceivable,
            note: "الرصيد الموجب في دفتر المناديب (صافي بعد الشحن)",
          },
          {
            label: "حركة النظام القديم (نقدية)",
            value: s.legacyCashNet,
            note: "الداخل − الخارج في الحركة القديمة",
          },
          {
            label: "اللي لينا (آجل العملاء)",
            value: s.receivable,
            note: "مش داخلة الخزينة لحد التحصيل",
          },
          {
            label: "ما لنا من السلف",
            value: s.advancesReceivable,
            note: "السلف القابلة للرد − المسدد منها (ليست مصروفًا)",
          },
          {
            label: "اللي علينا (آجل الموردين)",
            value: -s.payable,
            tone: "out",
            note: "مش خارجة من الخزينة لحد الدفع",
          },
          {
            label: "الإجمالي (فروق أخرى)",
            value: changeResidual,
            note: "الفرق المتبقي بعد البطاقات الخمسة",
          },
        ],
      });
    }
  }

  // ===== عرض فقط — كل الأرقام من نفس المتغيرات المحسوبة أعلاه =====
  const opExpenses = s.expenses - s.salfPeriod; // المصروفات بدون السلف (السلف حق لنا وليست مصروفًا)
  const damagePeriod = s.grossProfit - s.expenses + s.otherIncome - s.normalShipping - s.senderShipping - s.netProfit;
  const perfNet = s.netProfit + s.salfPeriod;
  const agentCollected = s.agentsReceivable;
  const moneyTotal = currentBalance + agentCollected;
  const rightsTotal = s.advancesReceivable + s.receivable;
  const ownedTotal = moneyTotal + s.stockValue + rightsTotal;
  const liabilitiesTotal = s.payable + s.agentsPayable;
  const sign = (n: number) => (n < 0 ? `−${fmtEGP(Math.abs(n))}` : fmtEGP(n));

  const Row = ({ label, value, note, tone, strong, onClick }: { label: string; value: number; note?: string; tone?: Tone; strong?: boolean; onClick?: () => void }) => (
    <div
      onClick={onClick}
      className={`rounded-xl border p-3 ${strong ? "col-span-2 bg-muted/60" : "bg-card"} ${onClick ? "cursor-pointer transition-colors hover:border-primary/50" : ""}`}
    >
      <p className={`text-xs leading-relaxed ${strong ? "font-bold text-foreground" : "text-muted-foreground"}`}>{label}</p>
      <p className={`mt-1 tabular-nums ${strong ? "text-base font-extrabold" : "text-sm font-bold"} ${tone === "in" ? "text-primary" : tone === "out" ? "text-destructive" : ""}`}>
        {sign(value)}
      </p>
      {note ? <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{note}</p> : null}
    </div>
  );
  const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div className="pt-3 first:pt-1">
      <p className="pb-2 text-xs font-bold text-muted-foreground">{title}</p>
      <div className="grid grid-cols-2 gap-2">{children}</div>
    </div>
  );

  async function syncIntegrations() {
    if (syncingIntegrations) return;
    setSyncingIntegrations(true);
    try {
      const result = await syncAllIntegrationsFn();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["kassebni-data"] }),
        queryClient.invalidateQueries({ queryKey: ["integration-sync"] }),
        queryClient.invalidateQueries({ queryKey: ["partner-integrations-sync"] }),
      ]);
      const modrator = result.modrator as Record<string, unknown>;
      const apps = Object.values((result.apps ?? {}) as Record<string, unknown>).filter((value): value is Record<string, unknown> => typeof value === "object" && value !== null);
      const failed = Number(modrator["failed"] ?? 0) + Number(modrator["deadLetter"] ?? 0) + apps.reduce((total, app) => total + Number(app["failed"] ?? 0) + Number(app["deadLetter"] ?? 0), 0);
      const delivered = Number(modrator["delivered"] ?? 0) + apps.reduce((total, app) => total + Number(app["delivered"] ?? 0), 0);
      const message = `تمت المزامنة: أُرسل ${delivered}، وفشل أو عُزل ${failed}.`;
      if (failed > 0 || Boolean(modrator["error"])) toast.warning(message);
      else toast.success(message);
    } catch {
      toast.warning("تعذرت المزامنة الآن، وستبقى المحاولات قابلة للإعادة.");
    } finally {
      setSyncingIntegrations(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-bold tracking-tight">نظرة عامة</h2>
          <Button variant="outline" size="sm" onClick={() => void syncIntegrations()} disabled={syncingIntegrations}>
            <RefreshCw className={`ml-2 h-4 w-4 ${syncingIntegrations ? "animate-spin" : ""}`} />
            تحديث المزامنة
          </Button>
        </div>
        <div className="w-40">
          <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["all", "today", "week", "month", "year"] as Period[]).map((p) => (
                <SelectItem key={p} value={p}>
                  {PERIOD_LABELS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Dialog open={distDetail !== null} onOpenChange={(open) => !open && setDistDetail(null)}>
        <DialogContent dir="rtl" className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{distDetail?.title}</DialogTitle>
            <DialogDescription>كل العمليات اللي جابت الرقم ده (كل الفترات).</DialogDescription>
          </DialogHeader>
          {distDetail && distDetail.rows.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">مفيش عمليات.</p>
          ) : (
            <div className="space-y-2.5">
              {distDetail?.rows.map((r, i) => (
                <div key={i}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-muted-foreground">{r.label}</span>
                    <span className={`text-sm font-semibold ${r.tone === "in" ? "text-primary" : r.tone === "out" ? "text-destructive" : ""}`}>
                      {sign(r.value)}
                    </span>
                  </div>
                  {r.note ? <p className="text-xs text-muted-foreground">{r.note}</p> : null}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Accordion type="multiple" className="space-y-3">
        {/* 1. الأداء المالي */}
        <AccordionItem value="sec-perf" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">1</span>
                <div className="text-right">
                  <span className="block text-base font-bold">الأداء المالي</span>
                  <span className="block text-xs font-normal text-muted-foreground">ماذا كسبنا أو خسرنا؟ — {PERIOD_LABELS[period]}</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <div className="grid grid-cols-2 gap-2">
                <Row label="أرباح البيع (قبل الشحن)" value={s.grossProfit} tone="in" note="سعر البيع − تكلفة البضاعة" onClick={() => openDistDetail("grossProfit")} />
                <Row label="الشحن العادي" value={-s.normalShipping} tone="out" />
                <Row label="شحن على الراسل" value={-s.senderShipping} tone="out" />
                <Row label="إيرادات أخرى" value={s.otherIncome} tone="in" onClick={() => openDistDetail("otherIncome")} />
                <Row label="المصروفات" value={-opExpenses} tone="out" note="بدون السلف — السلف حق لنا وليست مصروفًا" onClick={() => openDistDetail("otherExpenses")} />
                <Row label="التالف والخسائر" value={-damagePeriod} tone="out" onClick={() => openDistDetail("damage")} />
                <Row label={perfNet >= 0 ? "صافي الربح" : "صافي الخسارة"} value={perfNet} tone={perfNet < 0 ? "out" : "in"} strong />
              </div>
            </AccordionContent>
          </div>
        </AccordionItem>

        {/* 2. ما نملكه الآن */}
        <AccordionItem value="sec-owning" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">2</span>
                <div className="text-right">
                  <span className="block text-base font-bold">ما نملكه الآن</span>
                  <span className="block text-xs font-normal text-muted-foreground">ما الذي يخص المشروع وموجود أو مستحق له في هذه اللحظة؟</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <Group title="أموال">
                <Row label="الخزينة" value={currentBalance} />
                <Row label="مبالغ محصلة لدى المناديب" value={agentCollected} note="فلوس فعلية مستحقة من المناديب — منفصلة عن قيمة البضاعة" />
              </Group>
              <Group title="بضاعة (بسعر التكلفة)">
                <Row label="بضاعة في المخزن" value={s.warehouseValue} />
                <Row label={`بضاعة لدى المناديب (${fmtQty(s.custodyQty)} قطعة)`} value={s.custodyValue} note="بقيمة التكلفة — قيمة التحصيل المتوقع لا تُحسب قبل التسليم" />
                <Row label="إجمالي البضاعة" value={s.stockValue} strong />
              </Group>
              <Group title="حقوق مالية">
                <Row label="سلف لنا" value={s.advancesReceivable} note="نفس رقم «سلف لنا» في المستحقات — يُحسب مرة واحدة" onClick={() => openDistDetail("salf")} />
                <Row label="آجل العملاء" value={s.receivable} />
              </Group>
              <div className="pt-3"><Row label="إجمالي ما نملكه" value={ownedTotal} strong /></div>
              {s.negativeInventory.length > 0 && (
                <div className="mt-3 rounded-xl border border-destructive/50 p-3 text-sm">
                  <p className="font-semibold text-destructive">رصيد سالب في المخزون (قيمته محسوبة صفر)</p>
                  <ul className="mt-2 space-y-1">
                    {s.negativeInventory.map((r) => (
                      <li key={r.product_id}>{r.name}: الكمية {fmtQty(r.total_qty)} — الانحراف {fmtEGP(r.negative_deviation_value)}</li>
                    ))}
                  </ul>
                </div>
              )}
            </AccordionContent>
          </div>
        </AccordionItem>

        {/* 3. المستحقات */}
        <AccordionItem value="sec-dues" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">3</span>
                <div className="text-right">
                  <span className="block text-base font-bold">المستحقات</span>
                  <span className="block text-xs font-normal text-muted-foreground">من له عندنا؟ ومن لنا عنده؟</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <Group title="لنا">
                <Row label="عملاء (آجل)" value={s.receivable} tone="in" />
                <Row label="سلف لنا" value={s.advancesReceivable} tone="in" note="حق قائم وليست ربحًا أو مصروفًا" onClick={() => openDistDetail("salf")} />
                <Row label="مناديب (مبالغ محصلة لديهم)" value={s.agentsReceivable} tone="in" note="لا تشمل البضاعة التي يحملونها" />
                <Row label="إجمالي لنا" value={rightsTotal + s.agentsReceivable} strong />
              </Group>
              <Group title="علينا">
                <Row label="موردون (آجل)" value={s.payable} tone="out" />
                <Row label="مناديب (لصالحهم)" value={s.agentsPayable} tone="out" />
                <Row label="إجمالي علينا" value={liabilitiesTotal} strong />
              </Group>
            </AccordionContent>
          </div>
        </AccordionItem>

        {/* 4. الحالة الفعلية للمشروع */}
        <AccordionItem value="sec-status" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">4</span>
                <div className="text-right">
                  <span className="block text-base font-bold">الحالة الفعلية للمشروع</span>
                  <span className="block text-xs font-normal text-muted-foreground">أين يقف المشروع الآن مقارنة ببداية المدة؟</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/40 px-4 py-3">
                <span className="text-sm text-muted-foreground">رصيد أول المدة</span>
                {editing ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-32">
                      <Input inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
                    </div>
                    <Button size="sm" onClick={saveOpening} disabled={saving}>حفظ</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>إلغاء</Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => { setDraft(String(opening)); setEditing(true); }}
                    className="group inline-flex items-center gap-1.5 text-sm font-semibold hover:text-primary"
                  >
                    <span>{fmtEGP(opening)}</span>
                    <span className="text-xs font-normal text-muted-foreground group-hover:underline">تعديل</span>
                  </button>
                )}
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border bg-muted/30 p-4">
                  <p className="text-xs text-muted-foreground">رصيد المشروع الحالي</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums">{fmtEGP(projectBalance)}</p>
                </div>
                <div className="rounded-xl border bg-muted/30 p-4">
                  <p className="text-xs text-muted-foreground">التغير عن بداية المدة</p>
                  <p className={`mt-1 text-2xl font-bold tabular-nums ${projectChange > 0 ? "text-primary" : projectChange < 0 ? "text-destructive" : ""}`}>
                    {projectChange > 0 ? "+" : ""}{sign(projectChange)}
                  </p>
                </div>
              </div>
              <div className="mt-4 rounded-xl bg-muted/40 p-4">
                <p className="mb-1 text-xs leading-relaxed text-muted-foreground">
                  رصيد المشروع الحالي = ما نملكه − ما علينا (من الوضع الحالي، وليس بجمع الأرباح والمستحقات مرة أخرى)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Row label="بضاعة" value={s.stockValue} />
                  <Row label="+ خزينة" value={currentBalance} />
                  <Row label="+ سلف لنا" value={s.advancesReceivable} />
                  <Row label="+ مستحقات أخرى لنا (عملاء + مناديب)" value={s.receivable + s.agentsReceivable} />
                  <Row label="− علينا" value={-liabilitiesTotal} />
                  <Row label="= رصيد المشروع الحالي" value={projectBalance} strong />
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  {fmtEGP(projectBalance)} − {fmtEGP(opening)} = {sign(projectChange)}
                </p>
              </div>
            </AccordionContent>
          </div>
        </AccordionItem>
        {/* 5. رصيد البضاعة الآن */}
        <AccordionItem value="sec-stock" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">5</span>
                <div className="text-right">
                  <span className="block text-base font-bold">رصيد البضاعة الآن</span>
                  <span className="block text-xs font-normal text-muted-foreground">مخزن + عهدة المناديب · الكمية × سعر الشراء الحالي</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <StockBreakdown rows={stockRows ?? []} totalQty={s.stockQty} totalValue={s.stockValue} />
            </AccordionContent>
          </div>
        </AccordionItem>

        {/* 6. ملخصات الفترة */}
        <AccordionItem value="sec-summaries" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">6</span>
                <div className="text-right">
                  <span className="block text-base font-bold">ملخصات الفترة</span>
                  <span className="block text-xs font-normal text-muted-foreground">البيع والشراء والتحصيل والدفع والأموال الداخلة — {PERIOD_LABELS[period]}</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SummaryCard
                  title="البيع والشراء"
                  hint="من العمليات الفعّالة في الفترة المختارة"
                  rows={[
                    { label: "المبيعات", value: s.sales, tone: "in" },
                    { label: "المشتريات", value: s.purchases, tone: "out" },
                    { label: "الفرق", value: s.sales - s.purchases, emphasize: true },
                  ]}
                />
                <SummaryCard
                  title="التحصيل والدفع"
                  hint="حركة نقدية وتسوية أرصدة — مش بيع ولا شراء"
                  rows={[
                    { label: "تحصيل من العملاء", value: s.collections, tone: "in" },
                    { label: "دفع للموردين", value: s.supplierPayments, tone: "out" },
                    { label: "الصافي", value: s.collections - s.supplierPayments, emphasize: true },
                  ]}
                />
                <SummaryCard
                  title="أموال داخلة"
                  hint="أموال عمل تدخل الخزينة وتؤثر على المستفيد — ليست مبيعات ولا ربح"
                  rows={[{ label: "إجمالي الأموال الداخلة", value: s.moneyIn, tone: "in", emphasize: true }]}
                />
              </div>
            </AccordionContent>
          </div>
        </AccordionItem>

        {/* 7. إحصائيات التسليم */}
        <AccordionItem value="sec-delivery" className="border-0">
          <div className="h-full overflow-hidden rounded-2xl border bg-card shadow-card">
            <AccordionTrigger className="gap-3 px-5 py-4 text-right hover:no-underline sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">7</span>
                <div className="text-right">
                  <span className="block text-base font-bold">إحصائيات التسليم</span>
                  <span className="block text-xs font-normal text-muted-foreground">أداء المناديب والتسليم — {PERIOD_LABELS[period]}</span>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-5 pb-5 sm:px-6">
              <DeliveryStats since={periodStart(period)} />
            </AccordionContent>
          </div>
        </AccordionItem>
      </Accordion>

      <p className="text-xs text-muted-foreground">
        حركة الفترة المختارة من العمليات الجديدة: {fmtEGP(s.newCashPeriod)} — عدد العمليات الفعّالة:{" "}
        {fmtQty(s.opsCount)} — العمليات الملغاة (غير محسوبة): {fmtQty(s.cancelledCount)}
      </p>
    </div>
  );
}
