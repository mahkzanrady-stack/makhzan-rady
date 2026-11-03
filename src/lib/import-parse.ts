// تحليل بيانات الاستيراد: نص حر، تطبيع عربي، ومطابقة تقريبية للأسماء (اقتراح فقط — الربط النهائي بالمعرّف)
export const toLatinDigits = (s: string) => String(s ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

export const normAr = (s: string) =>
  toLatinDigits(String(s ?? ""))
    .trim().toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ").trim();

// مفتاح مقارنة: بدون "ال" التعريف وبدون مسافات
export const nameKey = (s: string) => normAr(s).split(" ").map((w) => (w.length > 3 && w.startsWith("ال") ? w.slice(2) : w)).join("");

export function lev(a: string, b: string) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n]!;
}

export type Pick<T> = { item?: T | undefined; note: string };

// يُرجع اقتراحًا فقط عند وجود تطابق واحد في أعلى درجة؛ عند التعدد لا يُقترح شيء
export function fuzzyPick<T>(items: T[], name: (t: T) => string, raw: string): Pick<T> {
  const r = normAr(raw); const rk = nameKey(raw);
  if (!r) return { note: "" };
  const tiers: [(t: T) => boolean, string][] = [
    [(t) => normAr(name(t)) === r, "مقترح بالاسم"],
    [(t) => nameKey(name(t)) === rk, "مقترح بتطابق الاسم بعد التوحيد"],
    [(t) => { const k = nameKey(name(t)); return k.length >= 3 && rk.length >= 3 && (k.includes(rk) || rk.includes(k)); }, "مقترح بتطابق جزئي — راجِع"],
  ];
  for (const [test, note] of tiers) {
    const ms = items.filter(test);
    if (ms.length === 1) return { item: ms[0], note };
    if (ms.length > 1) return { note: "أكثر من تطابق — اختر يدويًا" };
  }
  const scored = items.map((t) => { const k = nameKey(name(t)); return { t, d: lev(k, rk), max: Math.max(1, Math.floor(Math.max(k.length, rk.length) / 5)) }; }).filter((x) => x.d <= x.max);
  if (!scored.length) return { note: "" };
  const best = Math.min(...scored.map((x) => x.d));
  const top = scored.filter((x) => x.d === best);
  if (top.length === 1) return { item: top[0]!.t, note: "مقترح بتطابق تقريبي — راجِع" };
  return { note: "أكثر من تطابق — اختر يدويًا" };
}

// هل النص جدولي؟ (عمودان أو أكثر في أغلب الأسطر)
export function looksTabular(rows: string[][]) {
  if (rows.length < 2) return false;
  const multi = rows.filter((r) => r.filter((c) => c.trim()).length >= 3).length;
  return multi / rows.length >= 0.6;
}

export const FREE_HEADER = ["رقم الطلب", "اسم العميل", "الهاتف", "المنطقة", "المنتج", "الكمية", "السعر", "العنوان", "ملاحظات"];

const PHONE = /(?:\+?20|0020)?\s*0?1[0125](?:[\s-]?\d){8}/;
const LABELS: [RegExp, "name" | "phone" | "zone" | "address" | "notes" | "product" | "qty" | "price"][] = [
  [/^(الاسم|اسم العميل|العميل|name)$/, "name"],
  [/^(الهاتف|التليفون|الموبايل|رقم الهاتف|رقم التليفون|رقم الموبايل|جوال|phone|mobile)$/, "phone"],
  [/^(المنطقه|المحافظه|المدينه|zone|city|area)$/, "zone"],
  [/^(العنوان|address)$/, "address"],
  [/^(ملاحظات|ملاحظه|notes|note)$/, "notes"],
  [/^(المنتج|الصنف|الطلب|product|item)$/, "product"],
  [/^(الكميه|العدد|qty|quantity)$/, "qty"],
  [/^(السعر|الاجمالي|المبلغ|price|total)$/, "price"],
];

type Named = { name: string };

// نص حر (واتساب مثلًا): كل طلب كتلة مفصولة بسطر فارغ، أو سطر واحد لكل طلب إذا احتوى كل سطر على هاتف
export function parseFreeText(text: string, products: Named[], zones: Named[]): string[][] {
  const lines = toLatinDigits(text).split(/\r?\n/).map((l) => l.trim());
  let blocks: string[][] = [];
  let cur: string[] = [];
  for (const l of lines) {
    if (!l || /^[-=_*•]{3,}$/.test(l)) { if (cur.length) blocks.push(cur); cur = []; } else cur.push(l);
  }
  if (cur.length) blocks.push(cur);
  if (blocks.length === 1 && blocks[0]!.length > 1 && blocks[0]!.every((l) => PHONE.test(l))) blocks = blocks[0]!.map((l) => l.split(/\s*[,،|؛;-]\s+|\t/).filter(Boolean));

  const out: string[][] = [FREE_HEADER];
  blocks.forEach((b, bi) => {
    const f = { name: "", phone: "", zone: "", address: [] as string[], notes: [] as string[] };
    const items: { product: string; qty: string; price: string }[] = [];
    const rest: string[] = [];
    for (const raw of b) {
      let l = raw.replace(/^[•*\-–\d]+[.)]\s+/, "").trim();
      const lab = l.match(/^([^:：]{2,20})\s*[:：]\s*(.*)$/);
      if (lab) {
        const kind = LABELS.find(([re]) => re.test(normAr(lab[1]!)))?.[1];
        const v = lab[2]!.trim();
        if (kind === "name") { f.name = v; continue; }
        if (kind === "phone") { f.phone = v; continue; }
        if (kind === "zone") { f.zone = v; continue; }
        if (kind === "address") { f.address.push(v); continue; }
        if (kind === "notes") { f.notes.push(v); continue; }
        if (kind === "qty" && items.length) { items[items.length - 1]!.qty = v; continue; }
        if (kind === "price" && items.length) { items[items.length - 1]!.price = v; continue; }
        if (kind === "product") l = v;
      }
      const ph = l.match(PHONE);
      if (ph && !f.phone) { f.phone = ph[0]; l = l.replace(ph[0], " ").trim(); if (!l) continue; }
      // سطر منتج: يحتوي اسم منتج معروف أو كمية بصيغة ×/x/قطعة
      const qm = l.match(/(?:[x×*]\s*(\d+))|(?:(\d+)\s*(?:[x×*]|قطع|قطعه|قطعة|حبه|حبة|علب|علبه|علبة|pcs))|(?:عدد\s*(\d+))/i);
      const pm = l.match(/(\d+(?:\.\d+)?)\s*(?:ج\.?م|جنيه|ج|egp|le)(?!\p{L})/iu) ?? l.match(/(?:سعر|بسعر|السعر)\s*(\d+(?:\.\d+)?)/);
      const lk = nameKey(l);
      const prodHit = products.some((p) => { const k = nameKey(p.name); return k.length >= 3 && lk.includes(k); });
      if (prodHit || qm) {
        let pname = l.replace(qm?.[0] ?? "", " ").replace(pm?.[0] ?? "", " ").replace(/\s+/g, " ").trim();
        const hit = products.filter((p) => { const k = nameKey(p.name); return k.length >= 3 && lk.includes(k); }).sort((a, c) => c.name.length - a.name.length)[0];
        if (hit) pname = hit.name;
        items.push({ product: pname, qty: qm ? (qm[1] ?? qm[2] ?? qm[3] ?? "1") : "1", price: pm?.[1] ?? "" });
        continue;
      }
      if (!f.zone) {
        const z = zones.filter((zz) => { const k = nameKey(zz.name); return k.length >= 3 && lk.includes(k); });
        if (z.length === 1) { f.zone = z[0]!.name; const addr = l.trim(); if (nameKey(addr) !== nameKey(z[0]!.name)) f.address.push(addr); continue; }
      }
      rest.push(l);
    }
    if (!f.name && rest.length) f.name = rest.shift()!;
    if (!f.zone && rest.length) { const z = fuzzyPick(zones, (x) => x.name, rest[0]!); if (z.item) { f.zone = rest.shift()!; } }
    f.address.push(...rest);
    if (!items.length) items.push({ product: "", qty: "1", price: "" });
    const ref = `نص-${bi + 1}`;
    items.forEach((it) => out.push([ref, f.name, f.phone, f.zone, it.product, it.qty, it.price, f.address.join(" - "), f.notes.join(" - ")]));
  });
  return out;
}

// PDF: تجميع العناصر في أسطر بتسامح رأسي، وفصل الأعمدة عند وجود فراغ أفقي كبير
export type PdfItem = { str: string; x: number; y: number; w: number; h: number };
export function pdfItemsToLines(items: PdfItem[]): string[] {
  const its = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y);
  const rows: PdfItem[][] = [];
  for (const it of its) {
    const r = rows[rows.length - 1];
    const tol = Math.max(2, (it.h || 10) * 0.5);
    if (r && Math.abs(r[0]!.y - it.y) <= tol) r.push(it); else rows.push([it]);
  }
  return rows.map((r) => {
    const s = r.sort((a, b) => b.x - a.x); // عربي: من اليمين لليسار
    let line = s[0]!.str.trim();
    for (let i = 1; i < s.length; i++) {
      const prev = s[i - 1]!, it = s[i]!;
      const gap = prev.x - (it.x + it.w);
      const ch = (it.h || 10);
      line += (gap > ch * 1.5 ? "\t" : " ") + it.str.trim();
    }
    return line;
  });
}
