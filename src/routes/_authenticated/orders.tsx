import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MobileCards, CardItem, CardHead, CardField, CardValues, CardValue, AccordionList, DetailGrid, EmptyState, ListToolbar, StatusPill } from "@/components/data-cards";
import { Label } from "@/components/ui/label";
import { ChevronDown, Copy, Plus, Trash2, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { OrdersImport } from "@/components/orders-import";
import { PartyQuickAdd } from "@/components/party-quick-add";
import { OrderReturnReceive } from "@/components/order-return-receive";
import { toast } from "sonner";
import { fmtEGP, fmtDate } from "@/lib/dafter";
import {
  ORDER_STATUS, RETURN_STATE, SETTLE_STATUS, dafterRpc, newKey, selectCls, useAgents, useBeneficiaryList, useMerchantList, useOrders, useProductList, useProductNames, useProgress, useRefreshAll, useZones, type Order, type Zone,
} from "@/lib/delivery";

export const Route = createFileRoute("/_authenticated/orders")({
  head: () => ({
    meta: [
      { title: "الطلبات | dafter" },
      { name: "description", content: "إنشاء ومتابعة الطلبات: الإسناد، التأجيل، التسليم الكلي والجزئي." },
      { property: "og:title", content: "الطلبات | dafter" },
      { property: "og:description", content: "إنشاء ومتابعة الطلبات وحالاتها التشغيلية." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OrdersPage,
});

type Line = { product_id: string; variant_id: string; quantity: string; unit_price: string; unit_cost: string };

function orderSubtotal(order: Order) {
  return Number(order.total_amount ?? 0);
}
function orderCod(order: Order) {
  return orderSubtotal(order) + Number(order.shipping_cost ?? 0);
}

const DISPATCH_STATUS_LABEL = {
  send_succeeded: { label: "إرسال ناجح", tone: "success" as const },
  send_failed: { label: "فشل الإرسال", tone: "danger" as const },
  update_succeeded: { label: "تحديث ناجح", tone: "success" as const },
  update_failed: { label: "فشل التحديث", tone: "danger" as const },
};

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`تم نسخ ${label}`);
  } catch {
    toast.error(`تعذر نسخ ${label}`);
  }
}

function CopyValue({
  value,
  label,
  children,
  dir,
  className,
}: {
  value: string | number | null | undefined;
  label: string;
  children?: ReactNode;
  dir?: "ltr" | "rtl";
  className?: string;
}) {
  const text = value == null ? "" : String(value).trim();
  if (!text || text === "—") {
    return (
      <span dir={dir} className={className}>
        {children ?? "—"}
      </span>
    );
  }

  return (
    <span
      role="button"
      tabIndex={0}
      dir={dir}
      title={`اضغط لنسخ ${label}`}
      aria-label={`نسخ ${label}: ${text}`}
      className={cn(
        "cursor-pointer rounded-md transition-colors hover:bg-muted/70 active:opacity-70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        void copyText(text, label);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          void copyText(text, label);
        }
      }}
    >
      {children ?? text}
    </span>
  );
}

function DispatchStatusBadge({
  order,
  compact = false,
}: {
  order: Order;
  compact?: boolean;
}) {
  const meta = order.dispatch_status ? DISPATCH_STATUS_LABEL[order.dispatch_status] : undefined;
  if (!meta) return null;
  const failed = order.dispatch_status?.endsWith("failed");
  const metaText = `${order.dispatch_app ?? "Modrator"}${order.dispatch_at ? ` · ${fmtDate(order.dispatch_at)}` : ""}`;

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 text-xs">
        <span className={cn("font-semibold", failed ? "text-destructive" : "text-info")}>
          حالة الإرسال: {meta.label}
        </span>
        <span className="text-[10px] text-muted-foreground">{metaText}</span>
      </div>
    );
  }

  return (
    <div className="min-w-0" title={metaText}>
      <span
        className={cn(
          "block truncate text-[13.5px] font-extrabold leading-snug",
          failed ? "text-[#D64545]" : "text-[#1A9CB0]",
        )}
      >
        {meta.label}
      </span>
      <span className="block truncate text-[10px] text-[#8A9AA3]">{metaText}</span>
    </div>
  );
}

function OrderDetailCell({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <span className="mb-0.5 block truncate text-[11px] text-muted-foreground">{label}</span>
      <div className="min-w-0 break-words text-sm font-semibold text-foreground">{children}</div>
    </div>
  );
}

function orderProductSummary(order: Order) {
  const items = order.order_items ?? [];
  if (!items.length) return { name: "—", qty: 0 };
  const firstName = items[0]?.products?.name?.trim() || "—";
  const name = items.length > 1 ? `${firstName} (+${items.length - 1})` : firstName;
  const qty = items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
  return { name, qty };
}

function FaceField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 overflow-hidden text-right">
      <div className="truncate text-[11.5px] text-[#7C8B94]">{label}</div>
      <div className="truncate text-[14px] font-extrabold leading-snug text-[#14586E]">
        {children}
      </div>
    </div>
  );
}

type OrderCardProps = {
  order: Order;
  zones: Zone[] | undefined;
  onDeliver: (order: Order) => void;
  onReceive: (order: Order, mode: "full" | "partial") => void;
  onAssign: (order: Order) => void;
  onBackToNew: (order: Order) => void;
  onAction: (order: Order) => void;
};

function OrderCard({
  order: o,
  zones,
  onDeliver,
  onReceive,
  onAssign,
  onBackToNew,
  onAction,
}: OrderCardProps) {
  const [open, setOpen] = useState(false);
  const product = orderProductSummary(o);
  const choices = cardChoices(o);
  const governorate =
    o.customer_governorate ?? zones?.find((z) => z.id === o.zone_id)?.governorate?.name ?? "—";
  const region = o.customer_region ?? o.delivery_zones?.name ?? "—";
  const location = o.address ? `${region} — ${o.address}` : region;
  const operationalStatus =
    `${ORDER_STATUS[o.status] ?? o.status}${o.is_postponed && o.status !== "postponed" ? " · مؤجل" : ""}`;
  const returnLabel =
    o.return_state && o.return_state !== "none"
      ? RETURN_STATE[o.return_state] ?? o.return_state
      : null;

  async function copyOrderSummary(order: Order) {
    const itemSummary = orderProductSummary(order);
    const orderGovernorate =
      order.customer_governorate ??
      zones?.find((z) => z.id === order.zone_id)?.governorate?.name ??
      "—";
    const orderRegion = order.customer_region ?? order.delivery_zones?.name ?? "—";
    const address = order.address ? `${orderRegion} — ${order.address}` : orderRegion;
    const returnState =
      order.return_state && order.return_state !== "none"
        ? ` · ${RETURN_STATE[order.return_state] ?? order.return_state}`
        : "";
    const lines = [
      `رقم الطلب: #${order.order_no}`,
      ...(order.order_reference ? [`مرجع الطلب: ${order.order_reference}`] : []),
      `اسم العميل: ${order.beneficiaries?.name ?? "—"}`,
      `الهاتف: ${order.beneficiaries?.phone ?? "—"}`,
      `المحافظة: ${orderGovernorate}`,
      `المنطقة / العنوان: ${address}`,
      `المنتج: ${itemSummary.name}`,
      `عدد القطع: ${itemSummary.qty || "—"}`,
      `الإجمالي: ${order.shipping_cost_confirmed === false ? "بانتظار الشحن" : fmtEGP(orderCod(order))}`,
      `الحالة: ${ORDER_STATUS[order.status] ?? order.status}${order.is_postponed && order.status !== "postponed" ? " · مؤجل" : ""}${returnState}`,
    ];

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success("تم نسخ بيانات الطلب");
    } catch {
      toast.error("تعذر نسخ بيانات الطلب");
    }
  }

  const faceTotal =
    o.shipping_cost_confirmed === false
      ? null
      : `${new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(orderCod(o))} EGP`;

  return (
    <article
      dir="rtl"
      className={cn(
        "overflow-hidden rounded-[28px] border border-[#E3EDF2] bg-white shadow-[0_2px_14px_rgba(20,80,100,0.07)] transition-shadow",
        open && "shadow-card",
      )}
    >
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5">
        <span
          dir="ltr"
          className="inline-flex h-9 items-center rounded-full border border-[#D8E4EB] bg-[#EEF3F6] px-3.5 text-[13px] font-extrabold text-[#17708A]"
        >
          <CopyValue value={o.order_no} label="رقم الطلب" dir="ltr">
            #{o.order_no}
          </CopyValue>
        </span>
        {o.order_reference ? (
          <span dir="ltr" className="max-w-full truncate rounded-full border border-[#D8E4EB] bg-white px-3 py-2 text-xs font-bold text-[#14586E]">
            <CopyValue value={o.order_reference} label="مرجع الطلب" dir="ltr">
              مرجع: {o.order_reference}
            </CopyValue>
          </span>
        ) : null}
        <button
          type="button"
          aria-label="نسخ الطلب بالكامل"
          title="نسخ الطلب بالكامل"
          onClick={() => void copyOrderSummary(o)}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-2xl border border-[#DCE8EE] bg-white px-3.5 text-[13px] font-semibold text-[#14586E] shadow-[0_1px_4px_rgba(20,80,100,0.10)] transition-colors active:opacity-70"
        >
          <span>نسخ</span>
          <Copy className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 px-4 pb-4 pt-4">
        <FaceField label="اسم العميل">
          <CopyValue value={o.beneficiaries?.name} label="اسم العميل" />
        </FaceField>
        <FaceField label="رقم العميل">
          <CopyValue
            value={o.beneficiaries?.phone}
            label="رقم العميل"
            dir="ltr"
            className="inline-block max-w-full truncate"
          />
        </FaceField>
        <FaceField label="المحافظة">
          <span title={governorate}>
            <CopyValue value={governorate} label="المحافظة" />
          </span>
        </FaceField>

        <FaceField label="اسم المنتج">
          <span title={product.name}>
            <CopyValue value={product.name} label="اسم المنتج" />
          </span>
        </FaceField>
        <FaceField label="عدد القطع">
          <CopyValue value={product.qty || "—"} label="عدد القطع" />
        </FaceField>
        <FaceField label="الإجمالي">
          {faceTotal === null ? (
            <span className="block break-words text-[13px] leading-tight">بانتظار الشحن</span>
          ) : (
            <CopyValue value={orderCod(o)} label="الإجمالي" dir="ltr">
              {faceTotal}
            </CopyValue>
          )}
        </FaceField>

        <div className="min-w-0 overflow-hidden text-right">
          <div className="truncate text-[11.5px] text-[#7C8B94]">حالة الطلب</div>
          {choices.length > 0 ? (
            <div className="relative mt-0.5">
              <select
                aria-label="تغيير حالة الطلب"
                className="h-9 w-full min-w-0 max-w-full appearance-none rounded-full border border-[#D8E4EB] bg-white pl-8 pr-3 text-right text-[13px] font-bold text-[#14586E] shadow-[0_1px_4px_rgba(20,80,100,0.08)] focus:outline-none focus:ring-1 focus:ring-[#17708A]/40"
                value=""
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "deliver") onDeliver(o);
                  else if (value === "full") onReceive(o, "full");
                  else if (value === "partial") onReceive(o, "partial");
                  else if (value === "assign") onAssign(o);
                  else if (value === "new") void onBackToNew(o);
                }}
              >
                <option value="">{ORDER_STATUS[o.status] ?? o.status}</option>
                {choices.map((choice) => (
                  <option key={choice.v} value={choice.v}>
                    {choice.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#14586E]" />
            </div>
          ) : (
            <div className="mt-0.5 flex h-9 items-center rounded-full border border-[#D8E4EB] bg-white px-3 text-[13px] font-bold text-[#14586E] shadow-[0_1px_4px_rgba(20,80,100,0.08)]">
              <span className="truncate">{ORDER_STATUS[o.status] ?? o.status}</span>
            </div>
          )}
        </div>
        <div className="min-w-0 overflow-hidden text-right">
          <div className="truncate text-[11.5px] font-semibold text-[#1A9CB0]">حالة الإرسال</div>
          <div className="mt-0.5">
            {o.dispatch_status ? (
              <DispatchStatusBadge order={o} />
            ) : (
              <span className="text-sm text-[#8A9AA3]">—</span>
            )}
          </div>
        </div>
        <div className="min-w-0 overflow-hidden text-right">
          <div className="truncate text-[11.5px] text-[#7C8B94]">تاريخ الطلب</div>
          <div
            className="truncate text-[14px] font-extrabold leading-snug text-[#14586E]"
            title={fmtDate(o.occurred_at)}
          >
            {fmtDate(o.occurred_at)}
          </div>
        </div>
      </div>

      <div className="px-4 pb-4">
        <button
          type="button"
          className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-[#DCE8EE] bg-white text-[14px] font-semibold text-[#14586E] shadow-[0_1px_4px_rgba(20,80,100,0.06)] transition-colors active:opacity-70"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "إخفاء التفاصيل" : "عرض التفاصيل"}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
        </button>
      </div>

      {open ? (
        <div className="space-y-4 border-t border-[#E3EDF2] p-5">
          <div
            dir="rtl"
            className="grid grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-4"
          >
            <div dir="rtl" className="min-w-0 space-y-3">
              <OrderDetailCell label="كود الطلب">
                <CopyValue value={o.order_no} label="كود الطلب" dir="ltr">
                  #{o.order_no}
                </CopyValue>
              </OrderDetailCell>
              {o.order_reference ? (
                <OrderDetailCell label="مرجع الطلب">
                  <CopyValue value={o.order_reference} label="مرجع الطلب" dir="ltr" />
                </OrderDetailCell>
              ) : null}
              <OrderDetailCell label="تاريخ الطلب">{fmtDate(o.occurred_at)}</OrderDetailCell>
              <OrderDetailCell label="المستفيد">
                <CopyValue value={o.beneficiaries?.name} label="اسم العميل" />
              </OrderDetailCell>
              <OrderDetailCell label="رقم الهاتف">
                <CopyValue
                  value={o.beneficiaries?.phone}
                  label="رقم الهاتف"
                  dir="ltr"
                  className="block truncate"
                />
              </OrderDetailCell>
              {o.beneficiaries?.alternate_phone ? (
                <OrderDetailCell label="الهاتف البديل">
                  <CopyValue
                    value={o.beneficiaries.alternate_phone}
                    label="الهاتف البديل"
                    dir="ltr"
                  />
                </OrderDetailCell>
              ) : null}
              <OrderDetailCell label="المحافظة">
                <CopyValue value={governorate} label="المحافظة" />
              </OrderDetailCell>
              <OrderDetailCell label="المنطقة / العنوان">
                <CopyValue value={location} label="العنوان" />
              </OrderDetailCell>
              {o.beneficiaries?.city ? (
                <OrderDetailCell label="المدينة / المركز">
                  <CopyValue value={o.beneficiaries.city} label="المدينة / المركز" />
                </OrderDetailCell>
              ) : null}
              {o.beneficiaries?.landmark ? (
                <OrderDetailCell label="العلامة المميزة">
                  <CopyValue value={o.beneficiaries.landmark} label="العلامة المميزة" />
                </OrderDetailCell>
              ) : null}
              {o.notes ? (
                <OrderDetailCell label="ملاحظات">
                  <CopyValue value={o.notes} label="الملاحظات" />
                </OrderDetailCell>
              ) : null}
              {o.order_items && o.order_items.length > 0 ? (
                <OrderDetailCell label="بنود المنتجات">
                  <ul className="space-y-1 text-sm font-semibold text-foreground">
                    {o.order_items.map((item, index) => (
                      <li key={index}>
                        <CopyValue value={item.products?.name?.trim()} label="اسم المنتج">
                          {item.products?.name?.trim() || "—"}
                        </CopyValue>
                        {" × "}
                        {item.quantity}
                      </li>
                    ))}
                  </ul>
                </OrderDetailCell>
              ) : null}
            </div>

            <div dir="ltr" className="min-w-0 space-y-3">
              <OrderDetailCell label="إجمالي المنتجات">
                <CopyValue value={orderSubtotal(o)} label="إجمالي المنتجات">
                  {fmtEGP(orderSubtotal(o))}
                </CopyValue>
              </OrderDetailCell>
              <OrderDetailCell label="تكلفة الشحن">
                {o.shipping_cost_confirmed === false ? (
                  "لم يُحدد في دفتر"
                ) : (
                  <CopyValue value={o.shipping_cost} label="تكلفة الشحن">
                    {fmtEGP(o.shipping_cost)}
                  </CopyValue>
                )}
              </OrderDetailCell>
              <OrderDetailCell label="الإجمالي الكلي">
                {o.shipping_cost_confirmed === false ? (
                  "بانتظار تحديد الشحن"
                ) : (
                  <CopyValue value={orderCod(o)} label="الإجمالي الكلي">
                    {fmtEGP(orderCod(o))}
                  </CopyValue>
                )}
              </OrderDetailCell>
              <OrderDetailCell label="الحالة التشغيلية">
                <span>
                  {operationalStatus}
                  {returnLabel ? <span className="block text-destructive">{returnLabel}</span> : null}
                </span>
              </OrderDetailCell>
              <OrderDetailCell label="حالة التقفيل">
                {SETTLE_STATUS[o.settlement_status] ?? o.settlement_status}
              </OrderDetailCell>
              <OrderDetailCell label="حالة الإرسال">
                {o.dispatch_status ? <DispatchStatusBadge order={o} /> : "—"}
              </OrderDetailCell>
              {o.modrator_order_id ? (
                <OrderDetailCell label="معرّف Modrator">
                  <CopyValue value={o.modrator_order_id} label="معرّف Modrator" dir="ltr" />
                </OrderDetailCell>
              ) : null}
              <OrderDetailCell label="المندوب">
                <CopyValue value={o.agents?.name} label="اسم المندوب" />
              </OrderDetailCell>
              <OrderDetailCell label="التاجر">
                <CopyValue value={o.merchant?.name} label="اسم التاجر" />
              </OrderDetailCell>
            </div>
          </div>

          <div className="flex justify-end border-t border-border/60 pt-3">
            <Button size="sm" variant="outline" onClick={() => onAction(o)}>
              إجراء
            </Button>
          </div>
        </div>
      ) : null}

    </article>
  );
}

function OrdersPage() {
  const { data: orders, error: ordersError } = useOrders();
  const { data: agents } = useAgents();
  const { data: zones } = useZones();
  const { data: merchants } = useMerchantList();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [agentF, setAgentF] = useState("");
  const [merchantF, setMerchantF] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("merchant_id") ?? "");
  const [createOpen, setCreateOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [actOrder, setActOrder] = useState<Order | null>(null);
  const [deliverOrder, setDeliverOrder] = useState<Order | null>(null);
  const [recv, setRecv] = useState<{ order: Order; mode: "full" | "partial" } | null>(null);
  const [assignOrder, setAssignOrder] = useState<Order | null>(null);
  const refresh = useRefreshAll();

  /** رجوع الطلب لحالة «جديد»: يحرّر المندوب ويُعيده لقائمة الانتظار */
  async function backToNew(o: Order) {
    try {
      await dafterRpc("dafter_order_action", { p_order_id: o.id, p_action: "unassign", p_agent_id: null, p_postponed_until: null });
      toast.success(`الطلب #${o.order_no} رجع لحالة جديد`);
      refresh();
    } catch { /* toast */ }
  }


  const filtered = (orders ?? []).filter((o) => {
    if (status === "due" ? o.settlement_status !== "due" : status === "closed" ? o.settlement_status !== "closed" : status && o.status !== status) return false;
    if (agentF && o.agent_id !== agentF) return false;
    if (merchantF && o.merchant_id !== merchantF) return false;
    if (q.trim() && !`${o.order_no} ${o.order_reference ?? ""} ${o.beneficiaries?.name ?? ""} ${o.delivery_zones?.name ?? ""} ${o.agents?.name ?? ""}`.includes(q.trim())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">الطلبات</h1>
        <div className="flex gap-2"><Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="ml-1 h-4 w-4" />استيراد</Button><Button onClick={() => setCreateOpen(true)}><Plus className="ml-1 h-4 w-4" />طلب جديد</Button></div>
      </div>
      <ListToolbar
        search={q}
        onSearch={setQ}
        placeholder="بحث برقم الطلب أو المستفيد أو المنطقة أو المندوب"
        filterCount={[status, agentF, merchantF].filter(Boolean).length}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        resultCount={filtered.length}
        onClear={() => { setStatus(""); setAgentF(""); setMerchantF(""); setQ(""); }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5"><Label>الحالة</Label>
            <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">كل الحالات</option>
              {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="due">مستحق للتقفيل</option><option value="closed">مغلق / تمت تسويته</option>
            </select></div>
          <div className="space-y-1.5"><Label>المندوب</Label>
            <select className={selectCls} value={agentF} onChange={(e) => setAgentF(e.target.value)}>
              <option value="">كل المناديب</option>
              {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label>التاجر</Label>
            <select className={selectCls} value={merchantF} onChange={(e) => setMerchantF(e.target.value)}>
              <option value="">كل التجار</option>
              {(merchants ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select></div>
        </div>
      </ListToolbar>
      {ordersError ? (
        <div role="alert" className="py-8 text-center text-sm text-destructive">
          حدث خطأ أثناء تحميل الطلبات: {ordersError.message}
        </div>
      ) : !orders ? (
        <p className="py-8 text-center text-sm text-muted-foreground">جاري التحميل...</p>
      ) : !filtered.length ? (
        <EmptyState title={orders.length ? "لا توجد طلبات مطابقة" : "لا توجد طلبات بعد"} hint={orders.length ? "جرّب تعديل البحث أو مسح الفلاتر." : "اضغط «طلب جديد» أو «استيراد» للبدء."} />
      ) : (
        <AccordionList className="gap-5">
          {filtered.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              zones={zones}
              onDeliver={(order) => setDeliverOrder(order)}
              onReceive={(order, mode) => setRecv({ order, mode })}
              onAssign={(order) => setAssignOrder(order)}
              onBackToNew={backToNew}
              onAction={(order) => setActOrder(order)}
            />
          ))}
        </AccordionList>
      )}

      <OrdersImport open={importOpen} onClose={() => setImportOpen(false)} />
      <CreateOrder open={createOpen} onClose={() => setCreateOpen(false)} zones={zones ?? []} />
      <OrderActions order={actOrder} onClose={() => setActOrder(null)} agents={agents ?? []} onDeliver={setDeliverOrder} onReceive={(o, m) => setRecv({ order: o, mode: m })} />
      <Deliver order={deliverOrder} onClose={() => setDeliverOrder(null)} />
      <OrderReturnReceive order={recv?.order ?? null} mode={recv?.mode ?? "full"} onClose={() => setRecv(null)} />
      <AssignDialog key={assignOrder?.id} order={assignOrder} agents={(agents ?? []).filter((a) => a.is_active)} onClose={() => setAssignOrder(null)} />

    </div>
  );
}

function CreateOrder({ open, onClose, zones }: { open: boolean; onClose: () => void; zones: { id: string; name: string; is_active: boolean }[] }) {
  const { data: products } = useProductList();
  const { data: customers } = useBeneficiaryList();
  const { data: merchants } = useMerchantList();
  const refresh = useRefreshAll();
  const [customerId, setCustomerId] = useState("");
  const [merchantId, setMerchantId] = useState("");
  const [custName, setCustName] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [alternatePhone, setAlternatePhone] = useState("");
  const [city, setCity] = useState("");
  const [landmark, setLandmark] = useState("");
  const [zone, setZone] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [shippingCost, setShippingCost] = useState("0");
  const [lines, setLines] = useState<Line[]>([{ product_id: "", variant_id: "", quantity: "1", unit_price: "", unit_cost: "" }]);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newKey());
  const subtotal = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unit_price || 0), 0);
  const shipping = Number(shippingCost || 0);
  const totalCod = subtotal + shipping;

  function setLine(i: number, patch: Partial<Line>) {
    setLines((previous) => previous.map((line, index) => (index === i ? { ...line, ...patch } : line)));
  }
  function selectCustomer(id: string) {
    setCustomerId(id);
    const customer = customers?.find((entry) => entry.id === id);
    setCustName(customer?.name ?? "");
    setCustPhone(customer?.phone ?? "");
    setAlternatePhone(customer?.alternate_phone ?? "");
    setCity(customer?.city ?? "");
    setLandmark(customer?.landmark ?? "");
  }
  async function submit() {
    if (!custName.trim()) { toast.error("اكتب اسم العميل"); return; }
    if (!zone) { toast.error("اختار منطقة التوصيل"); return; }
    if (!Number.isFinite(shipping) || shipping < 0) { toast.error("تكلفة الشحن غير صحيحة"); return; }
    const items = lines.filter((line) => line.product_id);
    if (!items.length) { toast.error("أضف منتجًا واحدًا على الأقل"); return; }
    for (const line of items) {
      if (!(Number(line.quantity) > 0)) { toast.error("الكمية لازم تكون أكبر من صفر"); return; }
      if (line.unit_price === "" || !Number.isFinite(Number(line.unit_price)) || Number(line.unit_price) < 0) { toast.error("سعر البيع غير صحيح"); return; }
      if (line.unit_cost === "" || !Number.isFinite(Number(line.unit_cost)) || Number(line.unit_cost) < 0) { toast.error("سعر التكلفة غير صحيح"); return; }
    }
    setBusy(true);
    try {
      await dafterRpc("dafter_create_order", {
        p_beneficiary_id: customerId || null,
        p_customer_name: custName.trim(),
        p_customer_phone: custPhone.trim() || null,
        p_alternate_phone: alternatePhone.trim() || null,
        p_city: city.trim() || null,
        p_landmark: landmark.trim() || null,
        p_merchant_id: merchantId || null,
        p_shipping_cost: shipping,
        p_zone_id: zone,
        p_idempotency_key: keyRef.current,
        p_address: address.trim() || null,
        p_notes: notes.trim() || null,
        p_items: items.map((line) => ({
          product_id: line.product_id,
          variant_id: line.variant_id || null,
          quantity: Number(line.quantity),
          unit_price: Number(line.unit_price),
          unit_cost: Number(line.unit_cost),
        })),
      });
      toast.success("تم إنشاء الطلب");
      keyRef.current = newKey();
      setCustomerId(""); setMerchantId(""); setCustName(""); setCustPhone(""); setAlternatePhone(""); setCity(""); setLandmark("");
      setZone(""); setAddress(""); setNotes(""); setShippingCost("0");
      setLines([{ product_id: "", variant_id: "", quantity: "1", unit_price: "", unit_cost: "" }]);
      refresh(); onClose();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader><DialogTitle>طلب جديد</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <section className="space-y-2">
            <Label>بيانات العميل</Label>
            <select className={selectCls} value={customerId} onChange={(event) => selectCustomer(event.target.value)}>
              <option value="">عميل جديد</option>{(customers ?? []).map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ""}</option>)}
            </select>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><Label>اسم العميل</Label><Input value={custName} onChange={(event) => setCustName(event.target.value)} /></div>
              <div><Label>الهاتف</Label><Input dir="ltr" value={custPhone} onChange={(event) => setCustPhone(event.target.value)} /></div>
              <div><Label>رقم هاتف بديل</Label><Input dir="ltr" value={alternatePhone} onChange={(event) => setAlternatePhone(event.target.value)} /></div>
              <div><Label>المدينة / المركز</Label><Input value={city} onChange={(event) => setCity(event.target.value)} /></div>
              <div><Label>علامة مميزة للعنوان</Label><Input value={landmark} onChange={(event) => setLandmark(event.target.value)} /></div>
              <div><Label>منطقة التوصيل</Label>
                <select className={selectCls} value={zone} onChange={(event) => setZone(event.target.value)}>
                  <option value="">اختار</option>{zones.filter((entry) => entry.is_active).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
              </div>
            </div>
            <Input placeholder="العنوان" value={address} onChange={(event) => setAddress(event.target.value)} />
          </section>

          <section className="space-y-2">
            <Label>التاجر / المتجر</Label>
            <div className="flex gap-2">
              <select className={selectCls} value={merchantId} onChange={(event) => setMerchantId(event.target.value)}>
                <option value="">بدون تاجر</option>{(merchants ?? []).map((merchant) => <option key={merchant.id} value={merchant.id}>{merchant.name}{merchant.phone ? ` · ${merchant.phone}` : ""}</option>)}
              </select>
              <PartyQuickAdd kinds={["supplier"]} onCreated={setMerchantId} />
            </div>
          </section>

          <section className="space-y-2">
            <Label>بنود الطلب والأسعار</Label>
            <p className="text-xs text-muted-foreground">اختر المنتج لتعبئة سعر البيع والتكلفة تلقائيًا، ثم عدّل القيم حسب الحاجة.</p>
            {lines.map((line, index) => {
              const product = products?.find((entry) => entry.id === line.product_id);
              return (
                <div key={index} className="grid grid-cols-12 items-center gap-2">
                  <select className={`${selectCls} col-span-12 sm:col-span-4`} value={line.product_id}
                    onChange={(event) => {
                      const selected = products?.find((entry) => entry.id === event.target.value);
                      setLine(index, { product_id: event.target.value, variant_id: "", unit_price: String(selected?.sale_price ?? ""), unit_cost: String(selected?.purchase_price ?? "") });
                    }}>
                    <option value="">المنتج</option>{(products ?? []).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                  </select>
                  {product?.variants.length ? (
                    <select className={`${selectCls} col-span-12 sm:col-span-2`} value={line.variant_id}
                      onChange={(event) => {
                        const variant = product.variants.find((entry) => entry.id === event.target.value);
                        setLine(index, { variant_id: event.target.value, unit_price: variant?.sale_price == null ? line.unit_price : String(variant.sale_price) });
                      }}>
                      <option value="">المتغير</option>{product.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
                    </select>
                  ) : null}
                  <Input className="col-span-4 sm:col-span-1" type="number" min={0} placeholder="الكمية" aria-label="الكمية" value={line.quantity} onChange={(event) => setLine(index, { quantity: event.target.value })} />
                  <Input className="col-span-4 sm:col-span-2" type="number" min={0} placeholder="سعر البيع" aria-label="سعر البيع" value={line.unit_price} onChange={(event) => setLine(index, { unit_price: event.target.value })} />
                  <Input className="col-span-4 sm:col-span-2" type="number" min={0} placeholder="سعر التكلفة" aria-label="سعر التكلفة" value={line.unit_cost} onChange={(event) => setLine(index, { unit_cost: event.target.value })} />
                  <Button type="button" className="col-span-12 sm:col-span-1" variant="ghost" size="icon" aria-label="حذف البند" onClick={() => setLines((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              );
            })}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines((previous) => [...previous, { product_id: "", variant_id: "", quantity: "1", unit_price: "", unit_cost: "" }])}><Plus className="ml-1 h-4 w-4" />سطر</Button>
          </section>

          <section className="space-y-2">
            <Label>الشحن والإجماليات</Label>
            <div className="max-w-sm"><Label>تكلفة الشحن</Label><Input type="number" min={0} value={shippingCost} onChange={(event) => setShippingCost(event.target.value)} /></div>
            <div className="grid gap-2 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-3">
              <p>Subtotal <strong className="block">{fmtEGP(subtotal)}</strong></p>
              <p>Shipping Fee <strong className="block">{fmtEGP(shipping)}</strong></p>
              <p>Total COD <strong className="block text-primary">{fmtEGP(totalCod)}</strong></p>
            </div>
          </section>
          <Input placeholder="ملاحظات" value={notes} onChange={(event) => setNotes(event.target.value)} />
          <Button disabled={busy} onClick={submit} className="w-full">{busy ? "جاري الحفظ..." : "اعتماد الطلب"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** خيارات «تغيير الحالة» على وجه البطاقة — حسب ما يقبله قاعدة البيانات لكل حالة */
function cardChoices(o: Order) {
  const out: { v: string; label: string }[] = [];
  if (["received", "partially_delivered", "returned_partial"].includes(o.status)) {
    out.push({ v: "deliver", label: "تسليم" }, { v: "full", label: "مرتجع" }, { v: "partial", label: "مرتجع جزئي" });
  }
  if (["new", "postponed", "assigned"].includes(o.status)) out.push({ v: "assign", label: "مسند لمندوب" });
  if (["assigned", "postponed"].includes(o.status)) out.push({ v: "new", label: "جديد" });
  return out;
}

function AssignDialog({ order, agents, onClose }: { order: Order | null; agents: { id: string; name: string }[]; onClose: () => void }) {
  const refresh = useRefreshAll();
  const [agent, setAgent] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!order) return;
    if (!agent) { toast.error("اختار المندوب أو شركة الشحن"); return; }
    setBusy(true);
    try {
      await dafterRpc("dafter_order_action", { p_order_id: order.id, p_action: "assign", p_agent_id: agent, p_postponed_until: null });
      toast.success(`تم إسناد الطلب #${order.order_no}`);
      refresh(); onClose();
    } catch { /* toast */ } finally { setBusy(false); }
  }
  return (
    <Dialog open={!!order} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>إسناد الطلب{order ? ` #${order.order_no}${order.order_reference ? ` · مرجع ${order.order_reference}` : ""}` : ""} لمندوب</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <select className={selectCls} value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="">اختار المندوب/الشركة</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <Button disabled={busy || !agent} onClick={submit} className="w-full">إسناد الطلب</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_CHOICES: { v: string; label: string }[] = [

  { v: "deliver", label: "تسليم (كلي أو جزئي)" },
  { v: "postpone", label: "مؤجل" },
  { v: "pending_full", label: "مرتجع لم يتم استلامه" },
  { v: "pending_partial", label: "مرتجع جزئي لم يتم استلامه" },
  { v: "recv_full", label: "تم استلام المرتجع (كلي)" },
  { v: "recv_partial", label: "تم استلام المرتجع الجزئي" },
  { v: "none", label: "إزالة علامة المرتجع" },
];

function StatusChanger({ order, onDeliver, onDone, onReceive }: { order: Order; onDeliver: () => void; onDone: () => void; onReceive: (m: "full" | "partial") => void }) {
  const refresh = useRefreshAll();
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const inCustody = !["new", "postponed", "assigned", "cancelled", "returned_full"].includes(order.status);
  const choices = STATUS_CHOICES.filter((c) => {
    if (c.v === "postpone") return true;
    if (!inCustody) return false;
    if (c.v === "deliver") return ["received", "partially_delivered", "returned_partial"].includes(order.status);
    if (c.v === "none") return !!order.return_state && order.return_state !== "none";
    return true;
  });
  async function apply() {
    if (!choice) { toast.error("اختار الحالة الجديدة"); return; }
    if (choice === "deliver") { onDeliver(); return; }
    if (choice === "recv_full" || choice === "recv_partial") { onReceive(choice === "recv_full" ? "full" : "partial"); return; }
    setBusy(true);
    try {
      if (choice === "postpone") await dafterRpc("dafter_order_action", { p_order_id: order.id, p_action: "postpone", p_agent_id: null, p_postponed_until: until || null });
      else await dafterRpc("dafter_set_return_state", { p_order_id: order.id, p_state: choice, p_reason: reason || null });
      toast.success("تم تحديث الحالة"); refresh(); onDone();
    } catch { /* toast */ } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2 rounded-md border p-3">
      <Label>تعديل الحالة</Label>
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded bg-secondary px-2 py-1">التشغيل: {ORDER_STATUS[order.status]}</span>
        {order.is_postponed && <span className="rounded bg-secondary px-2 py-1">مؤجل{order.postponed_until ? ` حتى ${order.postponed_until}` : ""}</span>}
        <span className={`rounded px-2 py-1 ${order.return_state && order.return_state !== "none" ? "bg-destructive/10 text-destructive" : "bg-secondary"}`}>المرتجع: {order.return_state && order.return_state !== "none" ? RETURN_STATE[order.return_state] : "لا يوجد"}</span>
        <span className="rounded bg-secondary px-2 py-1">التسوية: {SETTLE_STATUS[order.settlement_status]}</span>
      </div>
      <select className={selectCls} value={choice} onChange={(e) => setChoice(e.target.value)}>
        <option value="">اختار الحالة الجديدة</option>
        {choices.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
      </select>
      {choice === "postpone" && <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />}
      {["pending_full", "pending_partial", "none"].includes(choice) && <Input placeholder="سبب التغيير (اختياري)" value={reason} onChange={(e) => setReason(e.target.value)} />}
      <Button size="sm" disabled={busy || !choice} onClick={apply}>تطبيق</Button>
      {!inCustody && <p className="text-xs text-muted-foreground">حالات التسليم والمرتجع تتاح بعد استلام المندوب للطلب.</p>}
    </div>
  );
}

type Hist = { id: string; created_at: string; old_status: string | null; new_status: string; old_settlement: string | null; new_settlement: string | null; old_return_state: string | null; new_return_state: string | null; reason: string | null; source: string; changed_by: string | null; user_id: string };
const SOURCE: Record<string, string> = { create_order: "إنشاء الطلب", system: "النظام", manual_return_state: "يدوي", return_received: "استلام مرتجع", order_action: "إجراء على الطلب", delivery: "تسليم", receipt: "استلام", closing: "تقفيل", return: "مرتجع" };

function StatusHistory({ orderId }: { orderId: string }) {
  const { data } = useQuery({
    queryKey: ["order_status_history", orderId],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).from("order_status_history").select("*").eq("order_id", orderId).order("created_at", { ascending: false });
      if (error) throw error;
      const rows = (data ?? []) as Hist[];
      const ids = [...new Set(rows.map((r) => r.changed_by ?? r.user_id).filter(Boolean))];
      const names = new Map<string, string>();
      if (ids.length) {
        const { data: ps } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
        for (const p of ps ?? []) names.set(p.id, p.full_name || p.email || "");
      }
      return rows.map((r) => ({ ...r, who: names.get(r.changed_by ?? r.user_id) ?? "" }));
    },
  });
  const desc = (h: Hist) => {
    const parts: string[] = [];
    if (h.old_status !== h.new_status) parts.push(`${h.old_status ? ORDER_STATUS[h.old_status] : "—"} ← ${ORDER_STATUS[h.new_status]}`);
    if (h.old_settlement !== h.new_settlement && h.new_settlement) parts.push(`التسوية: ${SETTLE_STATUS[h.new_settlement]}`);
    if ((h.old_return_state ?? "none") !== (h.new_return_state ?? "none")) parts.push(h.new_return_state && h.new_return_state !== "none" ? (RETURN_STATE[h.new_return_state] ?? h.new_return_state) : "إزالة علامة المرتجع");
    return parts.join(" · ") || "—";
  };
  return (
    <div className="space-y-1">
      <Label>سجل الحالات</Label>
      <div className="max-h-48 space-y-1 overflow-y-auto text-sm">
        {(data ?? []).map((h) => (
          <div key={h.id} className="rounded border p-2">
            <p>{desc(h)}</p>
            <p className="text-xs text-muted-foreground">{fmtDate(h.created_at)} · {SOURCE[h.source] ?? h.source}{h.who ? ` · ${h.who}` : ""}{h.reason ? ` · ${h.reason}` : ""}</p>
          </div>
        ))}
        {!data?.length && <p className="text-muted-foreground">لا يوجد سجل</p>}
      </div>
    </div>
  );
}

function OrderActions({ order, onClose, agents, onDeliver, onReceive }: { order: Order | null; onClose: () => void; agents: { id: string; name: string; is_active: boolean }[]; onDeliver: (o: Order) => void; onReceive: (o: Order, m: "full" | "partial") => void }) {
  const refresh = useRefreshAll();
  const [agent, setAgent] = useState("");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: prog } = useProgress(order ? [order.id] : []);
  const { data: pnames } = useProductNames();
  const itemSubtotal = (prog ?? []).reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0);
  const totalCod = itemSubtotal + Number(order?.shipping_cost ?? 0);

  async function act(action: string) {
    if (!order) return;
    if (action === "assign" && !agent) { toast.error("اختار المندوب"); return; }
    if (action === "cancel" && !confirm("تأكيد إلغاء الطلب؟")) return;
    setBusy(true);
    try {
      await dafterRpc("dafter_order_action", { p_order_id: order.id, p_action: action, p_agent_id: agent || null, p_postponed_until: until || null });
      toast.success("تم");
      refresh(); onClose();
    } catch { /* toast */ } finally { setBusy(false); }
  }
  const pre = order && ["new", "postponed", "assigned"].includes(order.status);
  return (
    <Dialog open={!!order} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>طلب #{order?.order_no}{order?.order_reference ? ` · مرجع ${order.order_reference}` : ""} — {order && ORDER_STATUS[order.status]}</DialogTitle></DialogHeader>
        {order && (
          <div className="space-y-4">
            <DetailGrid>
              <CardField label="اسم العميل">{order.beneficiaries?.name ?? "—"}</CardField>
              <CardField label="التاجر">{order.merchant?.name ?? "—"}</CardField>
              <CardField label="الهاتف البديل">{order.beneficiaries?.alternate_phone ?? "—"}</CardField>
              <CardField label="المحافظة">{order.customer_governorate ?? "—"}</CardField>
              <CardField label="المنطقة">{order.customer_region ?? order.delivery_zones?.name ?? "—"}</CardField>
              <CardField label="المدينة / المركز">{order.beneficiaries?.city ?? "—"}</CardField>
              <CardField label="العلامة المميزة">{order.beneficiaries?.landmark ?? "—"}</CardField>
              <CardField label="العنوان">{order.address ?? "—"}</CardField>
              <CardField label="Subtotal">{fmtEGP(itemSubtotal)}</CardField>
              <CardField label="تكلفة الشحن">{order.shipping_cost_confirmed === false ? "لم يُحدد في دفتر" : fmtEGP(order.shipping_cost)}</CardField>
              <CardField label="Total COD">{order.shipping_cost_confirmed === false ? "بانتظار تحديد الشحن" : fmtEGP(totalCod)}</CardField>
              {order.modrator_order_id ? <CardField label="معرف Modrator"><span className="inline-flex flex-wrap items-center gap-2"><StatusPill tone="muted">وارد من Modrator</StatusPill>{order.modrator_order_id}</span></CardField> : null}
            </DetailGrid>
            <MobileCards>
              {(prog ?? []).map((p) => (
                <CardItem key={p.order_item_id}>
                  <CardHead title={pnames?.get(p.product_id)?.name ?? "—"} subtitle={fmtEGP(p.unit_price)} />
                  <CardValues>
                    <CardValue label="كمية">{p.quantity}</CardValue>
                    <CardValue label="مستلم">{p.received_qty}</CardValue>
                    <CardValue label="مسلّم">{p.delivered_qty}</CardValue>
                    <CardValue label="مرتجع">{Number(p.returned_custody_qty) + Number(p.returned_delivered_qty)}</CardValue>
                  </CardValues>
                </CardItem>
              ))}
            </MobileCards>
            {pre && (
              <div className="flex gap-2">
                <select className={selectCls} value={agent} onChange={(e) => setAgent(e.target.value)}>
                  <option value="">اختار المندوب/الشركة</option>{agents.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <Button disabled={busy} onClick={() => act("assign")}>إسناد</Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Input type="date" className="w-44" value={until} onChange={(e) => setUntil(e.target.value)} />
              <Button variant="outline" disabled={busy} onClick={() => act("postpone")}>تأجيل</Button>
              {order.is_postponed && <Button variant="outline" disabled={busy} onClick={() => act("unpostpone")}>إلغاء التأجيل</Button>}
            </div>
            {pre && (
              <div className="flex gap-2">
                {order.agent_id && <Button variant="outline" disabled={busy} onClick={() => act("unassign")}>إلغاء الإسناد</Button>}
                <Button variant="destructive" disabled={busy} onClick={() => act("cancel")}>إلغاء الطلب</Button>
              </div>
            )}
            <StatusChanger order={order} onDeliver={() => { onDeliver(order); onClose(); }} onDone={onClose} onReceive={(m) => { onReceive(order, m); onClose(); }} />
            <StatusHistory orderId={order.id} />
            <p className="text-xs text-muted-foreground">الاستلام من صفحة «الاستلام»، والمرتجع والتقفيل من صفحة المندوب/شركة الشحن.</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Deliver({ order, onClose }: { order: Order | null; onClose: () => void }) {
  const refresh = useRefreshAll();
  const { data: prog } = useProgress(order ? [order.id] : []);
  const { data: pnames } = useProductNames();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newKey());
  const rows = useMemo(() => (prog ?? []).map((p) => ({ ...p, avail: Number(p.received_qty) - Number(p.delivered_qty) - Number(p.returned_custody_qty) })).filter((p) => p.avail > 0), [prog]);

  async function submit(all: boolean) {
    if (!order) return;
    const items = all ? [] : rows.map((r) => ({ order_item_id: r.order_item_id, quantity: Number(qty[r.order_item_id] || 0) })).filter((i) => i.quantity > 0);
    if (!all && !items.length) { toast.error("حدد كمية واحدة على الأقل"); return; }
    for (const i of items) { const r = rows.find((x) => x.order_item_id === i.order_item_id)!; if (i.quantity > r.avail) { toast.error("الكمية أكبر من المتاح بعهدة المندوب"); return; } }
    setBusy(true);
    try {
      await dafterRpc("dafter_record_delivery", { p_order_id: order.id, p_items: items, p_idempotency_key: keyRef.current, p_notes: null });
      toast.success("تم تسجيل التسليم");
      keyRef.current = newKey(); setQty({});
      refresh(); onClose();
    } catch { /* toast */ } finally { setBusy(false); }
  }
  return (
    <Dialog open={!!order} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>تسليم طلب #{order?.order_no}{order?.order_reference ? ` · مرجع ${order.order_reference}` : ""}</DialogTitle></DialogHeader>
        <MobileCards>
          {rows.map((r) => (
            <CardItem key={r.order_item_id}>
              <CardHead title={pnames?.get(r.product_id)?.name ?? "—"} subtitle={fmtEGP(r.unit_price)} />
              <CardField label="المتاح">{r.avail}</CardField>
              <CardField label="المسلّم الآن">
                <Input type="number" min={0} max={r.avail} value={qty[r.order_item_id] ?? ""} onChange={(e) => setQty({ ...qty, [r.order_item_id]: e.target.value })} />
              </CardField>
            </CardItem>
          ))}
        </MobileCards>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => submit(true)}>تسليم الكل</Button>
          <Button variant="outline" disabled={busy} onClick={() => submit(false)}>تسليم جزئي بالكميات</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
