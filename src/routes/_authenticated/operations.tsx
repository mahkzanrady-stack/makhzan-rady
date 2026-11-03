import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Filter, Package, Plus, Search, Trash2 } from "lucide-react";
import { AccordionCard, EmptyState, ListToolbar, StatusPill } from "@/components/data-cards";
import { toast } from "sonner";
import { fmtDate, fmtEGP, SALE_PARTY_KINDS } from "@/lib/dafter";
import { FormField, MovementTypePicker } from "@/components/dafter";
import { PartyQuickAdd } from "@/components/party-quick-add";

export const Route = createFileRoute("/_authenticated/operations")({
  head: () => ({
    meta: [
      { title: "العمليات | dafter" },
      {
        name: "description",
        content: "سجّل عملياتك التجارية: بيع، شراء، تحصيل، سداد، اموال خارجه، إيراد — وتابع أرشيف العمليات.",
      },
      { property: "og:title", content: "العمليات | dafter" },
      {
        property: "og:description",
        content: "سجّل عملياتك التجارية وتابع أرشيف العمليات بالتفاصيل والأسعار المحفوظة.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OperationsPage,
});

type OpType =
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
  | "damage";

const OP_LABELS: Record<OpType, string> = {
  sale: "بيع",
  purchase: "شراء",
  sale_return: "مرتجع بيع",
  purchase_return: "مرتجع شراء",
  customer_payment: "تحصيل من عميل",
  supplier_payment: "دفع لمورد",
  expense: "اموال خارجه",
  other_income: "إيراد آخر",
  money_in: "أموال داخلة",
  stock_adjustment: "تعديل مخزون",
  damage: "تالف",
};


const ALL_OP_LABELS: Record<string, string> = {
  ...OP_LABELS,
  opening_balance: "رصيد أول المدة",
};

const STATUS_LABELS: Record<string, string> = {
  active: "نشطة",
  cancelled: "ملغاة",
  reversal: "عكسية",
};

const ITEM_TYPES: OpType[] = ["sale", "purchase", "stock_adjustment", "damage"];
const PAYMENT_TYPES: OpType[] = ["customer_payment", "supplier_payment"];
const AMOUNT_ONLY_TYPES: OpType[] = ["expense", "other_income", "money_in"];

type Line = { key: string; productId: string; quantity: string };

type ReturnableItem = {
  productId: string;
  name: string;
  unit: string;
  unitPrice: number;
  sold: number;
  returned: number;
  remaining: number;
};

function newLine(): Line {
  return { key: crypto.randomUUID(), productId: "", quantity: "" };
}

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const fmtQty = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n);

function OperationsPage() {
  const queryClient = useQueryClient();

  // ---- نموذج عملية جديدة ----
  const [formOpen, setFormOpen] = useState(false);
  const [type, setType] = useState<OpType | null>(null);
  const [partyId, setPartyId] = useState("");
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [payMode, setPayMode] = useState<"cash" | "credit" | "partial">("cash");
  const [paidInput, setPaidInput] = useState("");
  const [amount, setAmount] = useState("");
  const [parentOpId, setParentOpId] = useState("");
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [commission, setCommission] = useState("");
  const [shipperId, setShipperId] = useState("");
  const [occurredAt, setOccurredAt] = useState(todayLocal());
  const [notes, setNotes] = useState("");
  const [expenseTypeId, setExpenseTypeId] = useState("");
  const [moneyInCategory, setMoneyInCategory] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: moneyTypes } = useQuery({
    queryKey: ["movement_types", "money"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("movement_types")
        .select("id, name")
        .eq("domain", "money")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  // ---- الأرشيف ----
  const [detailId, setDetailId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fType, setFType] = useState("all");
  const [fStatus, setFStatus] = useState("active");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [fParty, setFParty] = useState("all");
  const [fProduct, setFProduct] = useState("all");
  const [fMinTotal, setFMinTotal] = useState("");
  const [fMaxTotal, setFMaxTotal] = useState("");
  const [fMinPaid, setFMinPaid] = useState("");
  const [fRemaining, setFRemaining] = useState("all");
  const [fReference, setFReference] = useState("");
  const [fSearch, setFSearch] = useState("");

  const { data: products } = useQuery({
    queryKey: ["products", "with-prices"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, unit, sale_price, purchase_price")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: parties } = useQuery({
    queryKey: ["beneficiaries", "all"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("beneficiaries")
        .select("id, name, kind")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: operations } = useQuery({
    queryKey: ["operations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("operations")
        .select(
          "id, operation_no, type, status, context, total_amount, paid_amount, remaining_amount, cost_amount, reference, notes, occurred_at, beneficiary_id, parent_operation_id, beneficiaries(name, kind), operation_items(id, product_id, quantity, unit_price, unit_cost, total_price, total_cost, notes, products(name, unit))",
        )
        .order("occurred_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });

  const isItemType = type ? ITEM_TYPES.includes(type) : false;
  const isPaymentType = type ? PAYMENT_TYPES.includes(type) : false;
  const isAmountOnly = type ? AMOUNT_ONLY_TYPES.includes(type) : false;
  const isStockOnly = type === "stock_adjustment" || type === "damage";
  const needsMoney = type === "sale" || type === "purchase";
  const isReturn = type === "sale_return";
  const isPurchaseReturn = type === "purchase_return";

  const partyOptions = useMemo(() => {
    const list = parties ?? [];
    if (type === "sale" || type === "customer_payment" || type === "sale_return")
      return list.filter((p) => (SALE_PARTY_KINDS as readonly string[]).includes(p.kind));
    if (type === "purchase" || type === "supplier_payment" || type === "purchase_return") return list.filter((p) => p.kind === "supplier");
    return list;
  }, [parties, type]);

  // ---- مرتجع البيع ----
  const parentSale = useMemo(
    () => (operations ?? []).find((o) => o.id === parentOpId) ?? null,
    [operations, parentOpId],
  );

  const saleReturnChildren = useMemo(
    () =>
      (operations ?? []).filter(
        (o) => o.parent_operation_id === parentOpId && o.type === "sale_return" && o.status === "active",
      ),
    [operations, parentOpId],
  );

  const returnableItems = useMemo<ReturnableItem[]>(() => {
    if (!parentSale) return [];
    const returned = new Map<string, number>();
    for (const child of saleReturnChildren) {
      for (const i of child.operation_items ?? []) {
        returned.set(i.product_id, (returned.get(i.product_id) ?? 0) + Number(i.quantity));
      }
    }
    return (parentSale.operation_items ?? []).map((i: any) => {
      const done = returned.get(i.product_id) ?? 0;
      return {
        productId: i.product_id as string,
        name: (i.products?.name ?? "—") as string,
        unit: (i.products?.unit ?? "") as string,
        unitPrice: Number(i.unit_price),
        sold: Number(i.quantity),
        returned: done,
        remaining: Math.max(Number(i.quantity) - done, 0),
      };
    });
  }, [parentSale, saleReturnChildren]);

  const commissionNum = Math.max(Number(commission) || 0, 0);
  const returnTotal = returnableItems.reduce(
    (s: number, it: ReturnableItem) => s + (Number(returnQty[it.productId]) || 0) * it.unitPrice,
    0,
  );
  const prevRefunds = saleReturnChildren.reduce((s: number, o: any) => s + Number(o.paid_amount ?? 0), 0);
  const refundable = parentSale
    ? Math.min(Math.max(Number(parentSale.paid_amount) - prevRefunds, 0), returnTotal)
    : 0;
  const cashBack = Math.max(refundable - commissionNum, 0);

  // ---- مرتجع الشراء ----
  const parentPurchase = useMemo(
    () => (isPurchaseReturn ? ((operations ?? []).find((o) => o.id === parentOpId) ?? null) : null),
    [operations, parentOpId, isPurchaseReturn],
  );

  const purchaseReturnChildren = useMemo(
    () =>
      (operations ?? []).filter(
        (o) => o.parent_operation_id === parentOpId && o.type === "purchase_return" && o.status === "active",
      ),
    [operations, parentOpId],
  );

  const purchaseReturnableItems = useMemo<ReturnableItem[]>(() => {
    if (!parentPurchase) return [];
    const returned = new Map<string, number>();
    for (const child of purchaseReturnChildren) {
      for (const i of child.operation_items ?? []) {
        returned.set(i.product_id, (returned.get(i.product_id) ?? 0) + Number(i.quantity));
      }
    }
    return (parentPurchase.operation_items ?? []).map((i: any) => {
      const done = returned.get(i.product_id) ?? 0;
      return {
        productId: i.product_id as string,
        name: (i.products?.name ?? "—") as string,
        unit: (i.products?.unit ?? "") as string,
        unitPrice: Number(i.unit_price),
        sold: Number(i.quantity),
        returned: done,
        remaining: Math.max(Number(i.quantity) - done, 0),
      };
    });
  }, [parentPurchase, purchaseReturnChildren]);

  const prTotal = purchaseReturnableItems.reduce(
    (s: number, it: ReturnableItem) => s + (Number(returnQty[it.productId]) || 0) * it.unitPrice,
    0,
  );
  const prPrevRefunds = purchaseReturnChildren.reduce(
    (s: number, o: any) => s + Number(o.paid_amount ?? 0),
    0,
  );
  const prCashBack = parentPurchase
    ? Math.min(Math.max(Number(parentPurchase.paid_amount) - prPrevRefunds, 0), prTotal)
    : 0;
  const prPayableDrop = Math.max(prTotal - prCashBack, 0);

  function priceOf(productId: string) {
    const p = (products ?? []).find((x) => x.id === productId);
    if (!p) return 0;
    return Number(type === "purchase" ? p.purchase_price : p.sale_price);
  }

  const total = useMemo(() => {
    if (needsMoney)
      return lines.reduce(
        (s, l) => s + (l.productId ? Math.abs(Number(l.quantity) || 0) * priceOf(l.productId) : 0),
        0,
      );
    if (isPaymentType || isAmountOnly) return Number(amount) || 0;
    return 0;
  }, [lines, amount, type, products]);

  const paid = needsMoney
    ? payMode === "cash"
      ? total
      : payMode === "credit"
        ? 0
        : Number(paidInput) || 0
    : isPaymentType || isAmountOnly
      ? Number(amount) || 0
      : 0;
  const remaining = Math.max(total - paid, 0);

  function resetForm() {
    setPartyId("");
    setLines([newLine()]);
    setPayMode("cash");
    setPaidInput("");
    setAmount("");
    setParentOpId("");
    setReturnQty({});
    setCommission("");
    setShipperId("");
    setNotes("");
    setExpenseTypeId("");
    setOccurredAt(todayLocal());
    setEditingId(null);
  }

  function startNew() {
    setType(null);
    resetForm();
    setFormOpen(true);
  }

  // التعديل: نحمّل العملية في النموذج، وعند الحفظ نلغي القديمة ونسجّل المعدّلة
  function startEdit(o: any) {
    setType(o.type);
    setPartyId(o.beneficiary_id ?? "");
    setParentOpId(o.parent_operation_id ?? "");
    setNotes(o.notes ?? "");
    setOccurredAt(String(o.occurred_at).slice(0, 10));
    const items = (o.operation_items ?? []) as any[];
    setLines(
      items.length > 0
        ? items.map((i) => ({ key: crypto.randomUUID(), productId: i.product_id, quantity: String(i.quantity) }))
        : [newLine()],
    );
    const tot = Number(o.total_amount ?? 0);
    const pd = Number(o.paid_amount ?? 0);
    if (tot > 0 && pd >= tot) {
      setPayMode("cash");
      setPaidInput("");
    } else if (pd <= 0) {
      setPayMode("credit");
      setPaidInput("");
    } else {
      setPayMode("partial");
      setPaidInput(String(pd));
    }
    setAmount(tot > 0 ? String(tot) : "");
    setExpenseTypeId(
      o.type === "expense"
        ? (moneyTypes ?? []).find((t) => t.name === o.reference)?.id ?? ""
        : "",
    );
    setMoneyInCategory(o.type === "money_in" ? (o.category ?? o.reference ?? "") : "");
    setEditingId(o.id);
    setFormOpen(true);
  }

  async function save() {
    if (!type) return;

    if (isReturn) {
      if (!parentSale) {
        toast.error("اختر عملية البيع الأصلية");
        return;
      }
      const over = returnableItems.find(
        (it: ReturnableItem) => (Number(returnQty[it.productId]) || 0) > it.remaining,
      );
      if (over) {
        toast.error(`الكمية المرتجعة من ${over.name} أكبر من المتبقي (${fmtQty(over.remaining)})`);
        return;
      }
      const returnItems = returnableItems
        .filter((it: ReturnableItem) => (Number(returnQty[it.productId]) || 0) > 0)
        .map((it: ReturnableItem) => ({
          product_id: it.productId,
          quantity: Number(returnQty[it.productId]),
        }));
      if (returnItems.length === 0) {
        toast.error("حدد كمية مرتجعة لمنتج واحد على الأقل");
        return;
      }
      if (commissionNum > refundable && refundable > 0 && commissionNum > returnTotal) {
        toast.error("عمولة الشحن أكبر من قيمة المرتجع");
        return;
      }
      const shipperName = (parties ?? []).find((p) => p.id === shipperId)?.name ?? "";
      const noteParts = [notes.trim(), commissionNum > 0 && shipperName ? `عمولة شحن: ${shipperName}` : ""]
        .filter(Boolean)
        .join(" — ");
      setSaving(true);
      const { error } = await supabase.rpc("create_sale_return", {
        p_parent_operation_id: parentSale.id,
        p_items: returnItems,
        p_shipping_commission: commissionNum,
        p_occurred_at: new Date(`${occurredAt}T12:00:00`).toISOString(),
        p_notes: noteParts || null,
      } as never);
      setSaving(false);
      if (error) {
        toast.error(`ما اتسجلش المرتجع: ${error.message}`);
        return;
      }
      toast.success("تم تسجيل مرتجع البيع");
      setFormOpen(false);
      resetForm();
      setType(null);
      await queryClient.invalidateQueries({ queryKey: ["operations"] });
      await queryClient.invalidateQueries({ queryKey: ["inventory_effects"] });
      return;
    }

    if (isPurchaseReturn) {
      if (!parentPurchase) {
        toast.error("اختر فاتورة الشراء الأصلية");
        return;
      }
      const over = purchaseReturnableItems.find(
        (it: ReturnableItem) => (Number(returnQty[it.productId]) || 0) > it.remaining,
      );
      if (over) {
        toast.error(`الكمية المرتجعة من ${over.name} أكبر من المتبقي (${fmtQty(over.remaining)})`);
        return;
      }
      const returnItems = purchaseReturnableItems
        .filter((it: ReturnableItem) => (Number(returnQty[it.productId]) || 0) > 0)
        .map((it: ReturnableItem) => ({
          product_id: it.productId,
          quantity: Number(returnQty[it.productId]),
        }));
      if (returnItems.length === 0) {
        toast.error("حدد كمية مرتجعة لمنتج واحد على الأقل");
        return;
      }
      setSaving(true);
      const { error } = await supabase.rpc("create_purchase_return", {
        p_parent_operation_id: parentPurchase.id,
        p_items: returnItems,
        p_occurred_at: new Date(`${occurredAt}T12:00:00`).toISOString(),
        p_notes: notes.trim() || null,
      } as never);
      setSaving(false);
      if (error) {
        toast.error(`ما اتسجلش المرتجع: ${error.message}`);
        return;
      }
      toast.success("تم تسجيل مرتجع الشراء");
      setFormOpen(false);
      resetForm();
      setType(null);
      await queryClient.invalidateQueries({ queryKey: ["operations"] });
      await queryClient.invalidateQueries({ queryKey: ["inventory_effects"] });
      return;
    }



    if (isItemType) {
      const valid = lines.filter((l) => l.productId && Number(l.quantity) !== 0);
      if (valid.length === 0) {
        toast.error("أضف منتج واحد على الأقل بكمية صحيحة");
        return;
      }
      if (type !== "stock_adjustment" && valid.some((l) => Number(l.quantity) < 0)) {
        toast.error("الكمية لازم تكون أكبر من صفر");
        return;
      }
    }
    if (needsMoney) {
      if (total <= 0) {
        toast.error("إجمالي العملية لازم يكون أكبر من صفر");
        return;
      }
      if (payMode === "partial" && (paid <= 0 || paid >= total)) {
        toast.error("المدفوع في الجزئي لازم يكون أكبر من صفر وأقل من الإجمالي");
        return;
      }
      if (paid < total && !partyId) {
        toast.error(type === "sale" ? "اختر العميل للمتبقي" : "اختر المورد للمتبقي");
        return;
      }
    }
    if ((isPaymentType || isAmountOnly) && (Number(amount) || 0) <= 0) {
      toast.error("اكتب مبلغ صحيح");
      return;
    }
    if (type === "expense" && !expenseTypeId) {
      toast.error("اختر بند الاموال الخارجه");
      return;
    }
    if (isPaymentType && !partyId) {
      toast.error(type === "customer_payment" ? "اختر العميل" : "اختر المورد");
      return;
    }

    // أموال داخلة: خزينة فقط عبر create_money_in (فوق create_operation)
    if (type === "money_in") {
      if (!moneyInCategory) { toast.error("اختر التصنيف"); return; }
      if (!notes.trim()) { toast.error("اكتب البيان / الوصف"); return; }
      setSaving(true);
      if (editingId) {
        const { error: cancelErr } = await supabase.rpc("cancel_operation_cascade", {
          p_operation_id: editingId, p_reason: "تعديل العملية من الواجهة",
        } as never);
        if (cancelErr) { setSaving(false); toast.error(`ما اتعدلتش: ${cancelErr.message}`); return; }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: miErr } = await (supabase.rpc as any)("create_money_in", {
        p_amount: Number(amount) || 0,
        p_category: moneyInCategory,
        p_notes: notes.trim(),
        p_beneficiary_id: partyId || null,
        p_context: "business",
      });
      setSaving(false);
      if (miErr) { toast.error(`ما اتسجلتش: ${miErr.message}`); return; }
      toast.success(editingId ? "تم تعديل العملية بنجاح" : "تم تسجيل أموال داخلة بنجاح");
      setFormOpen(false);
      resetForm();
      setType(null);
      await queryClient.invalidateQueries();
      return;
    }


    // نثبّت سعر اللحظة داخل العملية: البيع بسعر البيع، الشراء بسعر الشراء، والتكلفة بسعر الشراء الحالي
    const items = isItemType
      ? lines
          .filter((l) => l.productId && Number(l.quantity) !== 0)
          .map((l) => {
            const p = (products ?? []).find((x) => x.id === l.productId);
            const buy = Number(p?.purchase_price ?? 0);
            const sell = Number(p?.sale_price ?? 0);
            return {
              product_id: l.productId,
              quantity: Number(l.quantity),
              unit_price: type === "purchase" ? buy : sell,
              unit_cost: buy,
            };
          })
      : [];

    setSaving(true);
    // عند التعديل: نلغي العملية القديمة أولًا (تُعكس آثارها) ثم نسجّل المعدّلة
    if (editingId) {
      const { error: cancelErr } = await supabase.rpc("cancel_operation_cascade", {
        p_operation_id: editingId,
        p_reason: "تعديل العملية من الواجهة",
      } as never);
      if (cancelErr) {
        setSaving(false);
        toast.error(`ما اتعدلتش: ${cancelErr.message}`);
        return;
      }
    }
    const { error } = await supabase.rpc("create_operation", {
      p_type: type,
      p_items: items,
      p_paid_amount: paid,
      p_total_amount: isStockOnly ? 0 : needsMoney ? null : Number(amount) || 0,
      p_beneficiary_id: partyId || null,
      p_parent_operation_id: parentOpId || null,
      p_context: "business",
      p_occurred_at: new Date(`${occurredAt}T12:00:00`).toISOString(),
      p_reference:
        type === "expense"
          ? (moneyTypes ?? []).find((t) => t.id === expenseTypeId)?.name ?? null
          : null,
      p_notes: notes.trim() || null,
    } as never);
    setSaving(false);

    if (error) {
      toast.error(`ما اتسجلتش: ${error.message}`);
      return;
    }
    toast.success(editingId ? "تم تعديل العملية بنجاح" : `تم تسجيل ${OP_LABELS[type]} بنجاح`);
    setFormOpen(false);
    resetForm();
    setType(null);
    await queryClient.invalidateQueries({ queryKey: ["operations"] });
    await queryClient.invalidateQueries({ queryKey: ["inventory_effects"] });
  }

  async function cancelOperation(id: string) {
    if (!window.confirm("متأكد إنك عايز تلغي العملية دي؟ هيتم عكس أثرها وهتفضل مسجلة كملغاة.")) return;
    // cascade: لو للعملية عمليات تابعة (مثل مصروف عمولة الشحن في المرتجع) تُعكس معها ذرّيًا
    const { error } = await supabase.rpc("cancel_operation_cascade", {
      p_operation_id: id,
      p_reason: "إلغاء من الواجهة",
    } as never);
    if (error) {
      toast.error(`ما اتلغتش: ${error.message}`);
      return;
    }
    toast.success("تم إلغاء العملية وعكس أثرها");
    await queryClient.invalidateQueries({ queryKey: ["operations"] });
    await queryClient.invalidateQueries({ queryKey: ["inventory_effects"] });
  }

  function clearFilters() {
    setFType("all");
    setFStatus("all");
    setFFrom("");
    setFTo("");
    setFParty("all");
    setFProduct("all");
    setFMinTotal("");
    setFMaxTotal("");
    setFMinPaid("");
    setFRemaining("all");
    setFReference("");
    setFSearch("");
  }

  const filtered = useMemo(() => {
    const from = fFrom ? new Date(`${fFrom}T00:00:00`) : null;
    const to = fTo ? new Date(`${fTo}T23:59:59`) : null;
    return (operations ?? []).filter((o) => {
      // البيع ومرتجع البيع والتحصيل من عميل تُدار من سياقاتها (الطلبات/المناديب) — لا تظهر هنا
      if (["sale", "sale_return", "customer_payment"].includes(o.type)) return false;
      if (fType !== "all" && o.type !== fType) return false;
      if (fStatus !== "all" && o.status !== fStatus) return false;
      const when = new Date(o.occurred_at);
      if (from && when < from) return false;
      if (to && when > to) return false;
      if (fParty !== "all" && o.beneficiary_id !== fParty) return false;
      if (fProduct !== "all" && !(o.operation_items ?? []).some((i: any) => i.product_id === fProduct))
        return false;
      if (fMinTotal && Number(o.total_amount) < Number(fMinTotal)) return false;
      if (fMaxTotal && Number(o.total_amount) > Number(fMaxTotal)) return false;
      if (fMinPaid && Number(o.paid_amount) < Number(fMinPaid)) return false;
      if (fRemaining === "open" && Number(o.remaining_amount ?? 0) <= 0) return false;
      if (fRemaining === "settled" && Number(o.remaining_amount ?? 0) > 0) return false;
      if (fReference.trim() && !String(o.reference ?? "").includes(fReference.trim())) return false;
      if (fSearch.trim()) {
        const hay = [
          ALL_OP_LABELS[o.type] ?? o.type,
          o.beneficiaries?.name ?? "",
          o.notes ?? "",
          o.reference ?? "",
          String(o.total_amount),
          (o.operation_items ?? []).map((i: any) => i.products?.name ?? "").join(" "),
        ].join(" ");
        if (!hay.includes(fSearch.trim())) return false;
      }
      return true;
    });
  }, [
    operations,
    fType,
    fStatus,
    fFrom,
    fTo,
    fParty,
    fProduct,
    fMinTotal,
    fMaxTotal,
    fMinPaid,
    fRemaining,
    fReference,
    fSearch,
  ]);

  const activeFilterCount = [
    fType !== "all",
    fStatus !== "all",
    !!fFrom,
    !!fTo,
    fParty !== "all",
    fProduct !== "all",
    !!fMinTotal,
    !!fMaxTotal,
    !!fMinPaid,
    fRemaining !== "all",
    !!fReference.trim(),
    !!fSearch.trim(),
  ].filter(Boolean).length;

  const detail = (operations ?? []).find((o) => o.id === detailId) ?? null;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">العمليات</h1>

      {/* أرشيف العمليات */}
      <AccordionCard icon={<Package className="size-4" />} title="العمليات" subtitle={`${filtered.length} عملية`} defaultOpen>
        <div className="flex justify-end">
          <Button size="sm" onClick={startNew}>
            <Plus className="ml-1 h-4 w-4" />
            عملية جديدة
          </Button>
        </div>
        <ListToolbar
          search={fSearch}
          onSearch={setFSearch}
          placeholder="ابحث بالنوع أو الطرف أو المنتج أو الملاحظات..."
          filterCount={activeFilterCount - (fSearch.trim() ? 1 : 0)}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          resultCount={filtered.length}
          onClear={clearFilters}
        >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <FormField label="نوع العملية">
                  <Select value={fType} onValueChange={setFType}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">كل الأنواع</SelectItem>
                      {Object.entries(ALL_OP_LABELS).filter(([k]) => !["sale", "sale_return", "customer_payment"].includes(k)).map(([k, label]) => (
                        <SelectItem key={k} value={k}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="الحالة">
                  <Select value={fStatus} onValueChange={setFStatus}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">كل الحالات</SelectItem>
                      <SelectItem value="active">نشطة</SelectItem>
                      <SelectItem value="cancelled">ملغاة</SelectItem>
                      <SelectItem value="reversal">عكسية</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="الطرف (عميل/مورد)">
                  <Select value={fParty} onValueChange={setFParty}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">الكل</SelectItem>
                      {(parties ?? []).map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="المنتج">
                  <Select value={fProduct} onValueChange={setFProduct}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">كل المنتجات</SelectItem>
                      {(products ?? []).map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="من تاريخ">
                  <Input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} dir="ltr" />
                </FormField>
                <FormField label="إلى تاريخ">
                  <Input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} dir="ltr" />
                </FormField>
                <FormField label="أقل إجمالي">
                  <Input
                    type="number"
                    step="any"
                    value={fMinTotal}
                    onChange={(e) => setFMinTotal(e.target.value)}
                    dir="ltr"
                    className="text-left"
                  />
                </FormField>
                <FormField label="أعلى إجمالي">
                  <Input
                    type="number"
                    step="any"
                    value={fMaxTotal}
                    onChange={(e) => setFMaxTotal(e.target.value)}
                    dir="ltr"
                    className="text-left"
                  />
                </FormField>
                <FormField label="أقل مدفوع">
                  <Input
                    type="number"
                    step="any"
                    value={fMinPaid}
                    onChange={(e) => setFMinPaid(e.target.value)}
                    dir="ltr"
                    className="text-left"
                  />
                </FormField>
                <FormField label="المتبقي">
                  <Select value={fRemaining} onValueChange={setFRemaining}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">الكل</SelectItem>
                      <SelectItem value="open">عليها متبقي</SelectItem>
                      <SelectItem value="settled">مسددة بالكامل</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="المرجع">
                  <Input value={fReference} onChange={(e) => setFReference(e.target.value)} />
                </FormField>
              </div>
        </ListToolbar>

          {!operations ? (
            <p className="py-8 text-center text-sm text-muted-foreground">جاري التحميل...</p>
          ) : filtered.length === 0 ? (
            <EmptyState
              title={(operations ?? []).length === 0 ? "لا توجد عمليات بعد" : "لا توجد عمليات مطابقة"}
              hint={(operations ?? []).length === 0 ? "اضغط «عملية جديدة» للبدء." : "جرّب تعديل البحث أو مسح الفلاتر."}
            />
          ) : (
            <div className="divide-y divide-border">
              {filtered.map((o) => (
                <div key={o.id} className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="min-w-0 space-y-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 text-sm font-bold" dir="ltr">#{o.operation_no}</span>
                      <span className="min-w-0 truncate font-bold text-secondary">{ALL_OP_LABELS[o.type] ?? o.type}</span>
                      <StatusPill tone={o.status === "active" ? "success" : o.status === "cancelled" ? "danger" : "muted"}>{STATUS_LABELS[o.status] ?? o.status}</StatusPill>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <p className="text-xs text-muted-foreground">{fmtDate(o.occurred_at)} · {o.beneficiaries?.name ?? "—"}</p>
                      <p className="text-sm font-bold text-secondary">{fmtEGP(Number(o.total_amount))}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-1 sm:flex sm:flex-wrap">
                    <Button size="sm" variant="outline" className="min-w-0" onClick={() => setDetailId(o.id)}>التفاصيل</Button>
                    {o.status === "active" && !["purchase_return", "opening_balance"].includes(o.type) && <Button size="sm" variant="ghost" onClick={() => startEdit(o)}>تعديل</Button>}
                    {o.status === "active" && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => cancelOperation(o.id)}>إلغاء</Button>}
                  </div>
                </div>
              ))}
            </div>
          )}
      </AccordionCard>

      {/* نموذج عملية جديدة */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {type
                ? editingId
                  ? `تعديل عملية — ${OP_LABELS[type]}`
                  : `عملية جديدة — ${OP_LABELS[type]}`
                : "اختر نوع العملية"}
            </DialogTitle>
          </DialogHeader>

          {!type ? (
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(OP_LABELS) as OpType[]).filter((t) => !["sale", "sale_return", "customer_payment"].includes(t)).map((t) => (
                <Button
                  key={t}
                  variant="outline"
                  size="lg"
                  className="h-14"
                  onClick={() => {
                    resetForm();
                    setType(t);
                  }}
                >
                  {OP_LABELS[t]}
                </Button>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={() => setType(null)}>
                ← تغيير نوع العملية
              </Button>

              <FormField label="التاريخ">
                <Input
                  type="date"
                  value={occurredAt}
                  onChange={(e) => setOccurredAt(e.target.value)}
                  dir="ltr"
                  className="text-left"
                />
              </FormField>

              {!isStockOnly && (!isAmountOnly || type === "expense" || type === "money_in") && (
                <FormField
                  label={
                    type === "sale" || type === "customer_payment" || isReturn
                      ? isReturn ? "العميل (اختره أولًا)" : "العميل"
                      : type === "purchase" || type === "supplier_payment" || isPurchaseReturn
                        ? isPurchaseReturn ? "المورد (اختره أولًا)" : "المورد"
                        : type === "expense" || type === "money_in"
                          ? "المستفيد (اختياري — مرجع فقط)"
                          : "الجهة (اختياري)"
                  }
                >
                  <div className="flex gap-2">
                  <div className="flex-1">
                  <Select
                    value={partyId || "none"}
                    onValueChange={(v) => {
                      setPartyId(v === "none" ? "" : v);
                      if (isReturn || isPurchaseReturn) { setParentOpId(""); setReturnQty({}); }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="اختر" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{isReturn || isPurchaseReturn ? "اختر" : "بدون"}</SelectItem>
                      {partyOptions.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  </div>
                  {!isReturn && !isPurchaseReturn && (
                    <PartyQuickAdd
                      kinds={
                        type === "sale" || type === "customer_payment"
                          ? SALE_PARTY_KINDS
                          : type === "purchase" || type === "supplier_payment"
                            ? (["supplier"] as const)
                            : (["other", "employee", "customer", "supplier", "shipping_company", "shipping_agent"] as const)
                      }
                      onCreated={setPartyId}
                    />
                  )}
                  </div>
                </FormField>
              )}

              {isPurchaseReturn && !partyId && (
                <p className="text-sm text-muted-foreground">اختر المورد أولًا لعرض فواتير الشراء الخاصة به.</p>
              )}
              {isPurchaseReturn && partyId && (
                <div className="space-y-3">
                  <FormField label="فاتورة الشراء الأصلية">
                    <Select
                      value={parentOpId || "none"}
                      onValueChange={(v) => {
                        setParentOpId(v === "none" ? "" : v);
                        setReturnQty({});
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="اختر فاتورة الشراء" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">اختر فاتورة الشراء</SelectItem>
                        {(operations ?? [])
                          .filter((o) => o.type === "purchase" && o.status === "active" && o.beneficiary_id === partyId)
                          .map((o) => (
                            <SelectItem key={o.id} value={o.id}>
                              {fmtDate(o.occurred_at)} — {o.beneficiaries?.name ?? "بدون مورد"} —{" "}
                              {fmtEGP(Number(o.total_amount))}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </FormField>

                  {parentPurchase && (
                    <>
                      <p className="text-xs text-muted-foreground">
                        المورد: {parentPurchase.beneficiaries?.name ?? "بدون مورد"} — الأسعار مأخوذة من
                        الفاتورة الأصلية ولا تتغير بتغير سعر المنتج.
                      </p>
                      {purchaseReturnableItems.map((it) => (
                        <div key={it.productId} className="space-y-2 rounded-lg border p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium">
                              {it.name} {it.unit ? `— ${it.unit}` : ""}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              سعر الشراء: {fmtEGP(it.unitPrice)}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            المشترى: {fmtQty(it.sold)} · المرتجع سابقًا: {fmtQty(it.returned)} · المتبقي
                            للإرجاع: {fmtQty(it.remaining)}
                          </p>
                          <Input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="الكمية المرتجعة"
                            value={returnQty[it.productId] ?? ""}
                            onChange={(e) =>
                              setReturnQty((q) => ({ ...q, [it.productId]: e.target.value }))
                            }
                            dir="ltr"
                            className="w-32 text-left"
                            disabled={it.remaining <= 0}
                          />
                        </div>
                      ))}

                      <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
                        <div className="flex justify-between">
                          <span>قيمة المرتجع</span>
                          <span className="font-medium">{fmtEGP(prTotal)}</span>
                        </div>
                        <div className="flex justify-between text-chart-2">
                          <span>المسترد نقدًا</span>
                          <span className="font-medium">{fmtEGP(prCashBack)}</span>
                        </div>
                        <div className="flex justify-between text-destructive">
                          <span>خصم من المستحق للمورد</span>
                          <span className="font-medium">{fmtEGP(prPayableDrop)}</span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {isReturn && !partyId && (
                <p className="text-sm text-muted-foreground">اختر العميل أولًا لعرض فواتير البيع الخاصة به.</p>
              )}
              {isReturn && partyId && (
                <div className="space-y-3">
                  <FormField label="فاتورة البيع الأصلية">
                    <Select
                      value={parentOpId || "none"}
                      onValueChange={(v) => {
                        setParentOpId(v === "none" ? "" : v);
                        setReturnQty({});
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="اختر فاتورة البيع" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">اختر فاتورة البيع</SelectItem>
                        {(operations ?? [])
                          .filter((o) => o.type === "sale" && o.status === "active" && o.beneficiary_id === partyId)
                          .map((o) => (
                            <SelectItem key={o.id} value={o.id}>
                              {fmtDate(o.occurred_at)} — {o.beneficiaries?.name ?? "بدون عميل"} —{" "}
                              {fmtEGP(Number(o.total_amount))}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </FormField>

                  {parentSale && (
                    <>
                      <p className="text-xs text-muted-foreground">
                        العميل: {parentSale.beneficiaries?.name ?? "بدون عميل"} — المدفوع في الفاتورة:{" "}
                        {fmtEGP(Number(parentSale.paid_amount))} · المتبقي على العميل:{" "}
                        {fmtEGP(Number(parentSale.remaining_amount ?? 0))}. الأسعار مأخوذة من الفاتورة الأصلية
                        ولا تتغير بتغير سعر المنتج.
                      </p>

                      {returnableItems.map((it) => (
                        <div key={it.productId} className="space-y-2 rounded-lg border p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium">
                              {it.name} {it.unit ? `— ${it.unit}` : ""}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              سعر البيع: {fmtEGP(it.unitPrice)}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            المباع: {fmtQty(it.sold)} · المرتجع سابقًا: {fmtQty(it.returned)} · المتبقي
                            للإرجاع: {fmtQty(it.remaining)}
                          </p>
                          <Input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="الكمية المرتجعة"
                            value={returnQty[it.productId] ?? ""}
                            onChange={(e) =>
                              setReturnQty((q) => ({ ...q, [it.productId]: e.target.value }))
                            }
                            dir="ltr"
                            className="w-32 text-left"
                            disabled={it.remaining <= 0}
                          />
                        </div>
                      ))}

                      <div className="space-y-2 rounded-lg border p-3">
                        <span className="text-sm font-medium">شركة / مندوب الشحن (اختياري)</span>
                        <Select
                          value={shipperId || "none"}
                          onValueChange={(v) => setShipperId(v === "none" ? "" : v)}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="اختر جهة الشحن" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">بدون</SelectItem>
                            {(parties ?? [])
                              .filter(
                                (p) => p.kind === "shipping_company" || p.kind === "shipping_agent",
                              )
                              .map((p) => (
                                <SelectItem key={p.id} value={p.id}>
                                  {p.name}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="عمولة الشحن المستقطعة"
                          value={commission}
                          onChange={(e) => setCommission(e.target.value)}
                          dir="ltr"
                          className="text-left"
                        />
                        <p className="text-xs text-muted-foreground">
                          العمولة تتسجل كمصروف شحن مستقل ويتم خصمها من المبلغ المسترد للعميل، ولا تزيد
                          مديونيته.
                        </p>
                      </div>

                      <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
                        <div className="flex justify-between">
                          <span>قيمة المرتجع</span>
                          <span className="font-medium">{fmtEGP(returnTotal)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>القابل للاسترداد نقدًا (حسب المدفوع)</span>
                          <span className="font-medium">{fmtEGP(refundable)}</span>
                        </div>
                        {commissionNum > 0 && (
                          <div className="flex justify-between text-muted-foreground">
                            <span>عمولة الشحن المستقطعة</span>
                            <span className="font-medium">
                              {fmtEGP(Math.min(commissionNum, refundable))}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between text-chart-2">
                          <span>المسترد للعميل نقدًا</span>
                          <span className="font-medium">{fmtEGP(cashBack)}</span>
                        </div>
                        <div className="flex justify-between text-destructive">
                          <span>خصم من مديونية العميل</span>
                          <span className="font-medium">
                            {fmtEGP(Math.max(returnTotal - refundable, 0))}
                          </span>
                        </div>
                        {commissionNum > refundable && (
                          <p className="pt-1 text-xs text-muted-foreground">
                            الجزء الزائد من العمولة ({fmtEGP(commissionNum - refundable)}) هيتسجل كمصروف شحن
                            غير مخصوم من الاسترداد.
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}


              {isItemType && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">المنتجات</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setLines((l) => [...l, newLine()])}
                    >
                      <Plus className="ml-1 h-4 w-4" /> بند
                    </Button>
                  </div>
                  {lines.map((line, i) => {
                    const price = priceOf(line.productId);
                    const qty = Number(line.quantity) || 0;
                    return (
                      <div key={line.key} className="space-y-2 rounded-lg border p-3">
                        <Select
                          value={line.productId || "none"}
                          onValueChange={(v) =>
                            setLines((ls) =>
                              ls.map((l, idx) => (idx === i ? { ...l, productId: v === "none" ? "" : v } : l)),
                            )
                          }
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="اختر المنتج" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">اختر المنتج</SelectItem>
                            {(products ?? []).map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name} — {p.unit}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <div className="flex items-center gap-2">
                          <Input
                            type="number"
                            step="any"
                            placeholder="الكمية"
                            value={line.quantity}
                            onChange={(e) =>
                              setLines((ls) =>
                                ls.map((l, idx) => (idx === i ? { ...l, quantity: e.target.value } : l)),
                              )
                            }
                            dir="ltr"
                            className="w-28 text-left"
                          />
                          {needsMoney && (
                            <span className="flex-1 text-xs text-muted-foreground">
                              {type === "sale" ? "سعر البيع" : "سعر الشراء"}: {fmtEGP(price)} · إجمالي
                              السطر: {fmtEGP(Math.abs(qty) * price)}
                            </span>
                          )}
                          {lines.length > 1 && (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {type === "stock_adjustment" && (
                    <p className="text-xs text-muted-foreground">
                      كمية موجبة = زيادة في المخزون، كمية بالسالب = نقص.
                    </p>
                  )}
                  {isStockOnly && (
                    <p className="text-xs text-muted-foreground">
                      دي عملية مخزون فقط — مش هيتسجل عليها أي حركة نقدية.
                    </p>
                  )}
                </div>
              )}

              {type === "expense" && (
                <FormField label="البند (إجباري)">
                  <MovementTypePicker domain="money" value={expenseTypeId} onChange={setExpenseTypeId} />
                </FormField>
              )}

              {type === "money_in" && (
                <FormField label="البند (إجباري)">
                  <MovementTypePicker domain="money" value={moneyInCategory} onChange={setMoneyInCategory} />
                </FormField>
              )}

              {(isPaymentType || isAmountOnly) && (
                <FormField label={isAmountOnly ? "المبلغ (جنيه)" : "المبلغ (جنيه)"}>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    dir="ltr"
                    className="text-left"
                  />
                </FormField>
              )}

              {isPaymentType && (
                <FormField label="العملية الأصلية (اختياري)">
                  <Select value={parentOpId || "none"} onValueChange={(v) => setParentOpId(v === "none" ? "" : v)}>
                    <SelectTrigger>
                      <SelectValue placeholder="بدون" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">بدون</SelectItem>
                      {(operations ?? [])
                        .filter(
                          (o) =>
                            o.status === "active" &&
                            Number(o.remaining_amount ?? 0) > 0 &&
                            o.type === (type === "customer_payment" ? "sale" : "purchase") &&
                            (!partyId || o.beneficiary_id === partyId),
                        )
                        .map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {fmtDate(o.occurred_at)} — {fmtEGP(Number(o.total_amount))} (متبقي{" "}
                            {fmtEGP(Number(o.remaining_amount))})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </FormField>
              )}

              {needsMoney && (
                <>
                  <FormField label="طريقة الدفع">
                    <Select value={payMode} onValueChange={(v) => setPayMode(v as typeof payMode)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cash">نقدي</SelectItem>
                        <SelectItem value="credit">آجل</SelectItem>
                        <SelectItem value="partial">جزئي</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>

                  {payMode === "partial" && (
                    <FormField label="المدفوع دلوقتي (جنيه)">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        value={paidInput}
                        onChange={(e) => setPaidInput(e.target.value)}
                        dir="ltr"
                        className="text-left"
                      />
                    </FormField>
                  )}

                  <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
                    <div className="flex justify-between">
                      <span>{type === "sale" ? "إجمالي البيع" : "إجمالي الشراء"}</span>
                      <span className="font-medium">{fmtEGP(total)}</span>
                    </div>
                    <div className="flex justify-between text-chart-2">
                      <span>المدفوع (حركة نقدية فعلية)</span>
                      <span className="font-medium">{fmtEGP(paid)}</span>
                    </div>
                    <div className="flex justify-between text-destructive">
                      <span>{type === "sale" ? "المتبقي على العميل" : "المتبقي للمورد"}</span>
                      <span className="font-medium">{fmtEGP(remaining)}</span>
                    </div>
                  </div>
                </>
              )}

              <FormField label={type === "money_in" ? "البيان / الوصف (إجباري)" : isAmountOnly ? "البيان / الوصف" : "ملاحظات (اختياري)"}>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
              </FormField>

              <Button className="w-full" size="lg" onClick={save} disabled={saving}>
                {saving ? "بيحفظ..." : "حفظ العملية"}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* تفاصيل العملية */}
      <Dialog open={!!detailId} onOpenChange={(v) => !v && setDetailId(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تفاصيل العملية</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <span className="text-muted-foreground">النوع</span>
                <span className="font-medium">{ALL_OP_LABELS[detail.type] ?? detail.type}</span>
                <span className="text-muted-foreground">التاريخ</span>
                <span className="font-medium">{fmtDate(detail.occurred_at)}</span>
                <span className="text-muted-foreground">الطرف الآخر</span>
                <span className="font-medium">{detail.beneficiaries?.name ?? "—"}</span>
                <span className="text-muted-foreground">الحالة</span>
                <span className="font-medium">{STATUS_LABELS[detail.status] ?? detail.status}</span>
                {detail.reference && (
                  <>
                    <span className="text-muted-foreground">المرجع</span>
                    <span className="font-medium">{detail.reference}</span>
                  </>
                )}
              </div>

              {(detail.operation_items ?? []).length > 0 && (
                <div className="overflow-x-auto rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>المنتج</TableHead>
                        <TableHead>الكمية</TableHead>
                        <TableHead>سعر الوحدة</TableHead>
                        <TableHead>تكلفة الوحدة</TableHead>
                        <TableHead>إجمالي السطر</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detail.operation_items.map((i: any) => (
                        <TableRow key={i.id}>
                          <TableCell>
                            {i.products?.name ?? "—"}
                            {i.products?.unit ? ` — ${i.products.unit}` : ""}
                          </TableCell>
                          <TableCell>{fmtQty(Number(i.quantity))}</TableCell>
                          <TableCell>{fmtEGP(Number(i.unit_price))}</TableCell>
                          <TableCell>{fmtEGP(Number(i.unit_cost))}</TableCell>
                          <TableCell>{fmtEGP(Number(i.total_price))}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              <div className="space-y-1 rounded-lg border bg-muted/40 p-3">
                <div className="flex justify-between">
                  <span>إجمالي العملية</span>
                  <span className="font-medium">{fmtEGP(Number(detail.total_amount))}</span>
                </div>
                <div className="flex justify-between text-chart-2">
                  <span>المدفوع</span>
                  <span className="font-medium">{fmtEGP(Number(detail.paid_amount))}</span>
                </div>
                <div className="flex justify-between text-destructive">
                  <span>المتبقي</span>
                  <span className="font-medium">{fmtEGP(Number(detail.remaining_amount ?? 0))}</span>
                </div>
                {Number(detail.cost_amount ?? 0) > 0 && (
                  <div className="flex justify-between border-t pt-1">
                    <span>تكلفة العملية</span>
                    <span className="font-medium">{fmtEGP(Number(detail.cost_amount))}</span>
                  </div>
                )}
              </div>

              <div>
                <p className="text-muted-foreground">الملاحظات</p>
                <p className="mt-1">{detail.notes ?? "—"}</p>
              </div>

              <p className="text-xs text-muted-foreground">
                الأسعار المعروضة هنا هي الأسعار المحفوظة وقت تسجيل العملية، ومش بتتغير لو سعر المنتج اتعدل
                بعد كده.
              </p>

              {detail.status === "active" && (
                <div className="flex gap-2 border-t pt-3">
                  {!["purchase_return", "opening_balance"].includes(detail.type) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const op = detail;
                        setDetailId(null);
                        startEdit(op);
                      }}
                    >
                      تعديل
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      const id = detail.id;
                      setDetailId(null);
                      cancelOperation(id);
                    }}
                  >
                    إلغاء العملية
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
