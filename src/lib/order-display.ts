export type OrderDisplayLike = {
  order_no: number | null | undefined;
  order_reference?: string | null;
};

/** الرقم الوحيد الذي يظهر للمستخدم: مرجع Modrator، ثم رقم دفتر الداخلي. */
export function orderDisplayCode(order: OrderDisplayLike | null | undefined): string {
  const reference = order?.order_reference?.trim();
  return reference || `#${order?.order_no ?? "?"}`;
}

/** القيمة النظيفة للنسخ والبحث دون بادئة #. */
export function orderCopyValue(order: OrderDisplayLike | null | undefined): string {
  const reference = order?.order_reference?.trim();
  return reference || String(order?.order_no ?? "?");
}
