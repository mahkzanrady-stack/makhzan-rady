/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, StatusPill } from "@/components/data-cards";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { Boxes, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fmtEGP } from "@/lib/dafter";

export const Route = createFileRoute("/_authenticated/products")({
  head: () => ({
    meta: [
      { title: "المنتجات | dafter" },
      { name: "description", content: "إدارة أصناف المخزن: الاسم والوحدة ورصيد أول المدة." },
      { property: "og:title", content: "المنتجات | dafter" },
      { property: "og:description", content: "إدارة أصناف المخزن: الاسم والوحدة ورصيد أول المدة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProductsPage,
});

type ProductRow = {
  id: string;
  name: string;
  unit: string;
  opening_stock: number;
  sale_price: number;
  purchase_price: number;
  notes: string | null;
  is_active: boolean;
  modrator_product_id?: string | null;
};

type VariantRow = {
  id: string;
  product_id: string;
  name: string;
  sale_price: number | null;
  purchase_price: number;
  modrator_variant_id: string | null;
  is_active: boolean;
};

const fmtQty = (n: number) =>
  new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n);

function ProductsPage() {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("قطعة");
  const [openingStock, setOpeningStock] = useState("0");
  const [purchasePrice, setPurchasePrice] = useState("0");
  const [salePrice, setSalePrice] = useState("0");
  const [notes, setNotes] = useState("");
  const [modratorProductId, setModratorProductId] = useState("");
  const [variants, setVariants] = useState<VariantRow[]>([]);
  const [originalVariantIds, setOriginalVariantIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();

  const { data: rows } = useQuery({
    queryKey: ["products", "all"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("products")
        .select(
          "id, name, unit, opening_stock, sale_price, purchase_price, notes, is_active, modrator_product_id",
        )
        .order("name");
      if (error) throw error;
      return (data ?? []) as ProductRow[];
    },
  });

  // ملخص المخزون محسوب في قاعدة البيانات (inventory_product_summary)
  // الحركة القديمة goods_transactions تُعرض منفصلة ولا تُضاف للرصيد لتجنب تكرار الكميات
  const { data: summary } = useQuery({
    queryKey: ["inventory_effects", "summary"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inventory_product_summary").select("*");
      if (error) throw error;
      return data ?? [];
    },
  });

  const stock = useMemo(() => {
    const m = new Map<string, NonNullable<typeof summary>[number]>();
    for (const r of summary ?? []) if (r.product_id) m.set(r.product_id, r);
    return m;
  }, [summary]);

  // قيمة البضاعة من المصدر الموحد product_stock_value (نفس مصدر لوحة التحكم)
  const { data: valueRows } = useQuery({
    queryKey: ["product_stock_value"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("product_stock_value")
        .select(
          "product_id, name, total_qty, stock_value, is_negative, negative_deviation_value, purchase_price, warehouse_qty, custody_qty",
        )
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as { product_id: string; stock_value: number }[];
    },
  });
  const stockValue = useMemo(() => {
    const m = new Map<string, { product_id: string; stock_value: number }>();
    for (const r of valueRows ?? []) m.set(r.product_id, r);
    return m;
  }, [valueRows]);

  const filtered = (rows ?? []).filter((p) =>
    !search.trim() ? true : `${p.name} ${p.unit} ${p.notes ?? ""}`.includes(search.trim()),
  );

  function openAdd() {
    setEditing(null);
    setName("");
    setUnit("قطعة");
    setOpeningStock("0");
    setPurchasePrice("0");
    setSalePrice("0");
    setNotes("");
    setModratorProductId("");
    setVariants([]);
    setOriginalVariantIds([]);
    setOpen(true);
  }

  function openEdit(p: ProductRow) {
    setEditing(p);
    setName(p.name);
    setUnit(p.unit);
    setOpeningStock(String(p.opening_stock));
    setPurchasePrice(String(p.purchase_price ?? 0));
    setSalePrice(String(p.sale_price ?? 0));
    setNotes(p.notes ?? "");
    setModratorProductId(p.modrator_product_id ?? "");
    void (async () => {
      const { data } = await (supabase as any)
        .from("product_variants")
        .select("id, product_id, name, sale_price, purchase_price, modrator_variant_id, is_active")
        .eq("product_id", p.id)
        .order("name");
      const loaded = (data ?? []) as VariantRow[];
      setVariants(loaded);
      setOriginalVariantIds(loaded.map((variant) => variant.id));
    })();
    setOpen(true);
  }

  async function save() {
    if (!name.trim()) {
      toast.error("اكتب اسم المنتج");
      return;
    }
    if (!unit.trim()) {
      toast.error("اكتب وحدة القياس (قطعة، كرتونة، كيلو...)");
      return;
    }
    const stockValue = Number(openingStock);
    if (!Number.isFinite(stockValue) || stockValue < 0) {
      toast.error("رصيد أول المدة لازم يكون رقم صحيح مش بالسالب");
      return;
    }
    const buy = Number(purchasePrice);
    const sell = Number(salePrice);
    if (!Number.isFinite(buy) || buy < 0 || !Number.isFinite(sell) || sell < 0) {
      toast.error("سعر الشراء وسعر البيع لازم يكونوا أرقام مش بالسالب");
      return;
    }

    setSaving(true);
    if (editing) {
      const { error } = await (supabase as any)
        .from("products")
        .update({
          name: name.trim(),
          unit: unit.trim(),
          opening_stock: stockValue,
          purchase_price: buy,
          sale_price: sell,
          notes: notes.trim() || null,
          modrator_product_id: modratorProductId.trim() || null,
        })
        .eq("id", editing.id);
      setSaving(false);
      if (error) {
        toast.error(
          error.code === "23505" ? "المنتج ده موجود قبل كده" : "حصلت مشكلة أثناء التعديل",
        );
        return;
      }
      toast.success("اتعدل المنتج — الأسعار الجديدة هتتطبق على العمليات الجديدة فقط");
    } else {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) {
        setSaving(false);
        return;
      }
      const { data: product, error } = await (supabase as any)
        .from("products")
        .insert({
          user_id: userData.user.id,
          name: name.trim(),
          unit: unit.trim(),
          opening_stock: stockValue,
          purchase_price: buy,
          sale_price: sell,
          notes: notes.trim() || null,
          modrator_product_id: modratorProductId.trim() || null,
        })
        .select("id")
        .single();
      setSaving(false);
      if (error) {
        toast.error(
          error.code === "23505" ? "المنتج ده موجود قبل كده" : "حصلت مشكلة أثناء الإضافة",
        );
        return;
      }
      toast.success("اتضاف المنتج");
      if (product?.id) await saveVariants(product.id);
    }
    if (editing) await saveVariants(editing.id);
    setOpen(false);
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  }

  async function saveVariants(productId: string) {
    const db = supabase as any;
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) throw new Error("auth_required");
    const currentExistingIds = new Set<string>();
    for (const variant of variants.filter((v) => v.name.trim())) {
      const values = {
        product_id: productId,
        name: variant.name.trim(),
        sale_price:
          variant.sale_price == null || Number.isNaN(Number(variant.sale_price))
            ? null
            : Number(variant.sale_price),
        purchase_price: Number(variant.purchase_price || 0),
        modrator_variant_id: variant.modrator_variant_id?.trim() || null,
        is_active: variant.is_active,
      };
      if (variant.id.startsWith("new-")) {
        const { error } = await db
          .from("product_variants")
          .insert({ ...values, user_id: userData.user.id });
        if (error) throw error;
      } else {
        currentExistingIds.add(variant.id);
        const { error } = await db
          .from("product_variants")
          .update(values)
          .eq("id", variant.id)
          .eq("product_id", productId)
          .eq("user_id", userData.user.id);
        if (error) throw error;
      }
    }
    const removedIds = originalVariantIds.filter((id) => !currentExistingIds.has(id));
    for (const id of removedIds) {
      const { data: linkedItems, error: linkError } = await db
        .from("order_items")
        .select("id")
        .eq("variant_id", id)
        .limit(1);
      if (linkError) throw linkError;
      if (linkedItems?.length) {
        const { error } = await db
          .from("product_variants")
          .update({ is_active: false })
          .eq("id", id)
          .eq("product_id", productId)
          .eq("user_id", userData.user.id);
        if (error) throw error;
      } else {
        const { error } = await db
          .from("product_variants")
          .delete()
          .eq("id", id)
          .eq("product_id", productId)
          .eq("user_id", userData.user.id);
        if (error) throw error;
      }
    }
  }

  async function remove(p: ProductRow) {
    const { error } = await supabase.from("products").delete().eq("id", p.id);
    if (error) {
      toast.error(
        error.code === "23503"
          ? "مينفعش يتحذف لأن ليه عمليات مسجلة. تقدر توقفه بدل الحذف."
          : "حصلت مشكلة أثناء الحذف",
      );
      return;
    }
    toast.success("اتحذف المنتج");
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  }

  async function toggleActive(p: ProductRow) {
    const { error } = await supabase
      .from("products")
      .update({ is_active: !p.is_active })
      .eq("id", p.id);
    if (error) {
      toast.error("حصلت مشكلة");
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">المنتجات</h2>
        <Button onClick={openAdd}>
          <Plus className="ml-2 h-4 w-4" />
          منتج جديد
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pr-9"
          placeholder="ابحث باسم المنتج أو الوحدة..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {!rows ? (
        <p className="py-10 text-center text-sm text-muted-foreground">جاري التحميل...</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={rows.length ? "لا توجد منتجات مطابقة" : "لا يوجد منتجات"}
          hint={rows.length ? "جرّب كلمة بحث أخرى." : "اضغط «منتج جديد» للبدء."}
          icon={<Boxes className="size-5" />}
        />
      ) : (
        <div className="grid items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => {
            const s = stock.get(p.id);
            const n = (v: unknown) => Number(v ?? 0);
            const balance = n(s?.total_qty ?? p.opening_stock);
            const movement: [string, number, string?][] = [
              ["أول المدة", n(p.opening_stock)],
              ["داخل", n(s?.in_qty), "text-chart-2"],
              ["خارج", n(s?.out_qty), "text-destructive"],
              ["مرتجع", n(s?.returned_qty)],
              ["تالف", n(s?.damaged_qty)],
              ["تسويات", n(s?.adjustment_qty)],
            ];
            return (
              <article
                key={p.id}
                className={cn(
                  "flex flex-col rounded-3xl border border-border bg-card",
                  !p.is_active && "opacity-70",
                )}
              >
                <header className="flex items-start gap-3 px-5 pt-5">
                  <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-primary">
                    <Boxes className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-bold">{p.name}</h3>
                    <div className="mt-1 flex items-center gap-2">
                      <button onClick={() => toggleActive(p)} title="تغيير الحالة">
                        <StatusPill tone={p.is_active ? "success" : "muted"}>
                          {p.is_active ? "فعّال" : "موقوف"}
                        </StatusPill>
                      </button>
                      <span className="text-xs text-muted-foreground">الوحدة: {p.unit}</span>
                    </div>
                    {p.modrator_product_id ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Modrator: {p.modrator_product_id}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="تعديل"
                      onClick={() => openEdit(p)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="حذف" onClick={() => remove(p)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </header>

                <div className="mx-5 mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-muted/60 p-4">
                  <div>
                    <p className="text-[11px] text-muted-foreground">إجمالي المخزون</p>
                    <p
                      className={cn(
                        "text-2xl font-extrabold leading-tight",
                        balance <= 0 ? "text-destructive" : "text-secondary",
                      )}
                    >
                      {fmtQty(balance)}
                    </p>
                    {balance <= 0 && <p className="text-[11px] font-bold text-destructive">خلص</p>}
                  </div>
                  <div className="text-end">
                    <p className="text-[11px] text-muted-foreground">قيمة البضاعة الآن</p>
                    <p className="text-lg font-extrabold leading-tight text-primary">
                      {fmtEGP(n(stockValue.get(p.id)?.stock_value))}
                    </p>
                  </div>
                  <div className="col-span-2 flex justify-between border-t border-border/70 pt-2 text-xs text-muted-foreground">
                    <span>
                      المخزن:{" "}
                      <b className="text-secondary">
                        {fmtQty(n(s?.warehouse_qty ?? p.opening_stock))}
                      </b>
                    </span>
                    <span>
                      عهدة المناديب: <b className="text-secondary">{fmtQty(n(s?.custody_qty))}</b>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 px-5 pt-4 text-sm">
                  <div>
                    <p className="text-[11px] text-muted-foreground">سعر الشراء</p>
                    <p className="font-bold">{fmtEGP(Number(p.purchase_price ?? 0))}</p>
                  </div>
                  <div className="text-end">
                    <p className="text-[11px] text-muted-foreground">سعر البيع</p>
                    <p className="font-bold">{fmtEGP(Number(p.sale_price ?? 0))}</p>
                  </div>
                </div>

                <div className="mt-auto grid grid-cols-3 gap-px overflow-hidden rounded-b-3xl border-t border-border/60 bg-border/60 mt-4">
                  {movement.map(([l, v, tone]) => (
                    <div key={l} className="bg-card px-2 py-2.5 text-center">
                      <p className="text-[11px] text-muted-foreground">{l}</p>
                      <p className={cn("text-sm font-bold", tone)}>{fmtQty(v)}</p>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "تعديل منتج" : "منتج جديد"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>اسم المنتج</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>وحدة القياس</Label>
              <Input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="قطعة، كرتونة، كيلو..."
              />
            </div>
            <div className="space-y-1.5">
              <Label>رصيد أول المدة</Label>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={openingStock}
                onChange={(e) => setOpeningStock(e.target.value)}
                dir="ltr"
                className="text-right"
              />
              {editing && (
                <p className="text-xs text-muted-foreground">
                  أي تعديل على رصيد أول المدة بيتسجل تلقائيًا في سجل التعديلات.
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>سعر الشراء</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  dir="ltr"
                  className="text-right"
                />
              </div>
              <div className="space-y-1.5">
                <Label>سعر البيع</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  dir="ltr"
                  className="text-right"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>ملاحظات (اختياري)</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
            <div className="space-y-1.5">
              <Label>معرف المنتج في Modrator (اختياري)</Label>
              <Input
                value={modratorProductId}
                onChange={(e) => setModratorProductId(e.target.value)}
                dir="ltr"
                className="text-left"
              />
            </div>
            <div className="space-y-2 rounded-xl border p-3">
              <div className="flex items-center justify-between">
                <Label>المتغيرات</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setVariants((v) => [
                      ...v,
                      {
                        id: `new-${Date.now()}`,
                        product_id: editing?.id ?? "",
                        name: "",
                        sale_price: 0,
                        purchase_price: 0,
                        modrator_variant_id: "",
                        is_active: true,
                      },
                    ])
                  }
                >
                  <Plus className="ml-1 size-3" />
                  إضافة متغير
                </Button>
              </div>
              {variants.map((variant, index) => (
                <div key={variant.id} className="grid grid-cols-12 gap-2">
                  <Input
                    className="col-span-12 sm:col-span-3"
                    placeholder="اسم المتغير"
                    value={variant.name}
                    onChange={(e) =>
                      setVariants((v) =>
                        v.map((x, i) => (i === index ? { ...x, name: e.target.value } : x)),
                      )
                    }
                  />
                  <Input
                    className="col-span-4 sm:col-span-2"
                    type="number"
                    min={0}
                    placeholder="سعر البيع"
                    value={variant.sale_price ?? ""}
                    onChange={(e) =>
                      setVariants((v) =>
                        v.map((x, i) =>
                          i === index ? { ...x, sale_price: Number(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                  <Input
                    className="col-span-4 sm:col-span-2"
                    type="number"
                    min={0}
                    placeholder="سعر التكلفة"
                    value={variant.purchase_price}
                    onChange={(e) =>
                      setVariants((v) =>
                        v.map((x, i) =>
                          i === index ? { ...x, purchase_price: Number(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                  <Input
                    className="col-span-10 sm:col-span-4"
                    placeholder="modrator_variant_id"
                    value={variant.modrator_variant_id ?? ""}
                    onChange={(e) =>
                      setVariants((v) =>
                        v.map((x, i) =>
                          i === index ? { ...x, modrator_variant_id: e.target.value } : x,
                        ),
                      )
                    }
                    dir="ltr"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setVariants((v) => v.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
            <Button className="w-full" onClick={save} disabled={saving}>
              {saving ? "بيحفظ..." : editing ? "احفظ التعديل" : "إضافة"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
