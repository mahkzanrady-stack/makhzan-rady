import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fmtEGP } from "@/lib/dafter";
import { dafterRpc, newKey, selectCls, useProductList, useRefreshAll, useZones } from "@/lib/delivery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fuzzyPick, looksTabular, normAr, parseFreeText, pdfItemsToLines, type PdfItem } from "@/lib/import-parse";

type Field = "" | "ref" | "customer" | "phone" | "zone" | "product" | "quantity" | "price" | "address" | "notes";
const FIELDS: Record<Exclude<Field, "">, string> = {
  ref: "رقم/مرجع الطلب", customer: "اسم العميل", phone: "الهاتف", zone: "المنطقة", product: "المنتج",
  quantity: "الكمية", price: "السعر", address: "العنوان", notes: "ملاحظات",
};
const SYN: Record<Exclude<Field, "">, string[]> = {
  ref: ["رقم الطلب", "مرجع", "order", "ref", "رقم"],
  customer: ["المستفيد", "العميل", "الاسم", "اسم", "customer", "name", "client"],
  phone: ["هاتف", "تليفون", "موبايل", "جوال", "phone", "mobile", "tel"],
  zone: ["المنطقة", "منطقة", "المحافظة", "zone", "area", "city", "مدينة"],
  product: ["المنتج", "منتج", "الصنف", "product", "item", "sku"],
  quantity: ["الكمية", "كمية", "عدد", "qty", "quantity"],
  price: ["السعر", "سعر", "price", "القيمة"],
  address: ["العنوان", "عنوان", "address"],
  notes: ["ملاحظات", "ملاحظة", "notes", "note"],
};
const norm = normAr;
const digits = (s: string) => String(s ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "");
const num = (s: string) => Number(String(s ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d.]/g, ""));

function guess(h: string): Field {
  const n = norm(h);
  for (const [f, list] of Object.entries(SYN)) if (list.some((w) => n.includes(norm(w)))) return f as Field;
  return "";
}

function splitText(text: string): string[][] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const cands = ["\t", ",", ";", "|", "،"];
  const d = cands.map((c) => [c, lines.slice(0, 10).reduce((s, l) => s + (l.split(c).length - 1), 0)] as const).sort((a, b) => b[1] - a[1])[0]!;
  return lines.map((l) => (d[1] > 0 ? l.split(d[0]) : l.split(/\s{2,}/)).map((c) => c.trim().replace(/^"|"$/g, "")));
}

type Named = { name: string };
// نص جدولي يُقرأ كأعمدة؛ غير ذلك يُحلل كنص حر (كتلة لكل طلب)
function parseText(text: string, prods: Named[], zones: Named[]): string[][] {
  const t = splitText(text);
  return looksTabular(t) ? t : parseFreeText(text, prods, zones);
}

async function readFile(f: File, prods: Named[], zones: Named[]): Promise<string[][]> {
  const name = f.name.toLowerCase();
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await f.arrayBuffer());
    const ws = wb.Sheets[wb.SheetNames[0]!]!;
    return (XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" }) as string[][]).filter((r) => r.some((c) => String(c).trim()));
  }
  if (name.endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const c = await (await doc.getPage(p)).getTextContent();
      const items: PdfItem[] = (c.items as { str: string; transform: number[]; width?: number; height?: number }[]).map((it) => ({ str: it.str, x: it.transform[4]!, y: it.transform[5]!, w: it.width ?? 0, h: it.height || Math.abs(it.transform[3] ?? 10) }));
      out.push(...pdfItemsToLines(items), "");
    }
    return parseText(out.join("\n"), prods, zones);
  }
  return parseText(await f.text(), prods, zones);
}

type Item = { product_id: string; quantity: string; unit_price: string; raw: string; note: string };
type Draft = { key: string; label: string; custName: string; custPhone: string; zone: string; zoneRaw: string; zoneNote?: string; address: string; notes: string; items: Item[]; error?: string | undefined };

export function OrdersImport({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: prods } = useProductList();
  const { data: zones } = useZones();
  const refresh = useRefreshAll();
  const qc = useQueryClient();
  const { data: batches } = useQuery({
    queryKey: ["import_batches"], enabled: open,
    queryFn: async () => { const { data, error } = await supabase.from("import_batches").select("id,batch_no,source_name,created_at,total_count,success_count,failed_count,failures").order("created_at", { ascending: false }).limit(20); if (error) throw error; return data; },
  });
  const [rows, setRows] = useState<string[][]>([]);
  const [hasHeader, setHasHeader] = useState(true);
  const [map, setMap] = useState<Field[]>([]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("");

  function load(r: string[][]) {
    if (!r.length) { toast.error("الملف فارغ أو غير مقروء"); return; }
    const width = Math.max(...r.map((x) => x.length));
    const g = Array.from({ length: width }, (_, i) => guess(r[0]?.[i] ?? ""));
    const header = g.filter(Boolean).length >= 2;
    setRows(r); setHasHeader(header); setMap(header ? g : Array(width).fill("")); setDrafts(null);
  }

  const body = hasHeader ? rows.slice(1) : rows;
  const width = map.length;

  function analyze() {
    const col = (f: Field) => map.indexOf(f);
    if (col("customer") < 0) { toast.error("حدد عمود اسم العميل"); return; }
    if (col("product") < 0) { toast.error("حدد عمود المنتج"); return; }
    const get = (r: string[], f: Field) => (col(f) >= 0 ? String(r[col(f)] ?? "").trim() : "");
    const groups = new Map<string, string[][]>();
    body.forEach((r, i) => { const k = get(r, "ref") || `row-${i}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); });
    const out: Draft[] = [];
    // الربط النهائي دائمًا بالـID. الاسم يُستخدم فقط كاقتراح، ولا يُقترح إلا عند تطابق واحد فقط
    for (const [k, rs] of groups) {
      const f = rs[0]!;
      const zr = get(f, "zone"); const zp = fuzzyPick((zones ?? []).filter((z) => z.is_active), (z) => z.name, zr); const zone = zp.item;
      out.push({
        key: newKey(), label: k.startsWith("row-") ? `سطر ${Number(k.slice(4)) + 1}` : k,
        custName: get(f, "customer"), custPhone: digits(get(f, "phone")),
        zone: zone?.id ?? "", zoneRaw: zr, zoneNote: zp.note, address: get(f, "address"), notes: get(f, "notes"),
        items: rs.map((r) => {
          const pr = get(r, "product"); const pp = fuzzyPick(prods ?? [], (x) => x.name, pr); const p = pp.item;
          const price = get(r, "price");
          return { raw: pr, note: pp.note, product_id: p?.id ?? "", quantity: String(num(get(r, "quantity")) || 1), unit_price: price ? String(num(price)) : String(p?.sale_price ?? "") };
        }),
      });
    }
    setDrafts(out);
  }

  const errs = (d: Draft) => {
    const e: string[] = [];
    if (!d.custName.trim()) e.push("اسم العميل مطلوب");
    if (!d.zone) e.push("المنطقة غير محددة");
    d.items.forEach((it, i) => {
      if (!it.product_id) e.push(`منتج ${i + 1} غير معروف`);
      if (!(Number(it.quantity) > 0)) e.push(`كمية ${i + 1} غير صحيحة`);
      if (it.unit_price === "" || !(Number(it.unit_price) >= 0)) e.push(`سعر ${i + 1} غير صحيح`);
    });
    return e;
  };
  const valid = useMemo(() => (drafts ?? []).filter((d) => !errs(d).length), [drafts]); // eslint-disable-line react-hooks/exhaustive-deps
  const upd = (i: number, patch: Partial<Draft>) => setDrafts((ds) => ds!.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const updItem = (i: number, k: number, patch: Partial<Item>) => setDrafts((ds) => ds!.map((d, j) => (j === i ? { ...d, items: d.items.map((it, m) => (m === k ? { ...it, ...patch } : it)) } : d)));

  async function commit() {
    if (!drafts?.length) return;
    if (!confirm(`اعتماد ${valid.length} طلب؟ الطلبات التي بها أخطاء لن تُنشأ وستُسجل كفاشلة في سجل الاستيراد.`)) return;
    setBusy(true);
    const done = new Set<string>(); const ids: string[] = []; const fails = new Map<string, string>();
    for (const d of valid) {
      try {
        const id = await dafterRpc<string>("dafter_create_order", {
          p_beneficiary_id: null, p_customer_name: d.custName.trim(), p_customer_phone: d.custPhone || null, p_zone_id: d.zone, p_idempotency_key: d.key, p_address: d.address || null, p_notes: d.notes || null,
          p_items: d.items.map((it) => ({ product_id: it.product_id, quantity: Number(it.quantity), unit_price: Number(it.unit_price) })),
        });
        done.add(d.key); if (id) ids.push(id);
      } catch (err) { fails.set(d.key, err instanceof Error ? err.message : String(err)); }
    }
    let batchNo = "";
    // سجل الدفعة: الناجح + الفاشل (أخطاء التحقق + أخطاء قاعدة البيانات) مع الأسباب
    const failures = [
      ...(drafts ?? []).filter((d) => errs(d).length).map((d) => ({ label: d.label, reason: errs(d).join(" · ") })),
      ...(drafts ?? []).filter((d) => fails.has(d.key)).map((d) => ({ label: d.label, reason: fails.get(d.key)! })),
    ];
    if (ids.length || failures.length) {
      try {
        const bid = await dafterRpc<string>("dafter_register_import_batch", { p_order_ids: ids, p_source_name: source || "نص ملصوق", p_total: drafts?.length ?? 0, p_failures: failures });
        const { data: b } = await supabase.from("import_batches").select("batch_no").eq("id", bid).maybeSingle();
        batchNo = b?.batch_no ? ` — دفعة استيراد #${b.batch_no}` : "";
      } catch { /* السبب ظاهر في الرسالة */ }
    }
    setBusy(false);
    qc.invalidateQueries({ queryKey: ["import_batches"] });
    setDrafts((ds) => ds!.filter((d) => !done.has(d.key)).map((d) => ({ ...d, error: fails.get(d.key) })));
    refresh();
    if (done.size) toast.success(`تم إنشاء ${done.size} طلب${batchNo}`);
    if (failures.length) toast.error(`فشل ${failures.length} طلب — السبب ظاهر تحت كل طلب${batchNo}`);
  }

  function reset() { setSource(""); setRows([]); setMap([]); setDrafts(null); setPasted(""); }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader><DialogTitle>استيراد طلبات</DialogTitle></DialogHeader>

        {!rows.length && (
          <div className="space-y-4">
            <div><Label>ملف (Excel أو CSV أو نص أو PDF)</Label>
              <Input type="file" accept=".xlsx,.xls,.csv,.txt,.tsv,.pdf" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setSource(f.name); try { load(await readFile(f, prods ?? [], zones ?? [])); } catch { toast.error("تعذرت قراءة الملف"); } }} />
            </div>
            <div><Label>أو الصق البيانات</Label>
              <textarea className="min-h-32 w-full rounded-md border bg-background p-2 text-sm" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="الاسم, الهاتف, المنطقة, المنتج, الكمية, السعر" />
              <Button className="mt-2" variant="outline" disabled={!pasted.trim()} onClick={() => { setSource("نص ملصوق"); load(parseText(pasted, prods ?? [], zones ?? [])); }}>قراءة النص</Button>
            </div>
            <p className="text-xs text-muted-foreground">نص حر (مثل رسائل واتساب): افصل كل طلب بسطر فارغ؛ يُستخرج الهاتف والمنطقة والمنتج والكمية تلقائيًا ويمكن تصحيحها قبل الاعتماد.</p>
            <p className="text-xs text-muted-foreground">الأسطر التي لها نفس «رقم/مرجع الطلب» تُجمع في طلب واحد. الربط النهائي بالمعرّف: اسم العميل وهاتفه يُكتبان مع الطلب مباشرة، والمنتج والمنطقة يُقترحان بالاسم — ولا يُقترح شيء عند وجود أكثر من تطابق.</p>
            <ImportHistory batches={batches ?? []} />
          </div>
        )}

        {rows.length > 0 && !drafts && (
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} />السطر الأول عناوين أعمدة</label>
            <p className="text-sm text-muted-foreground">طابق كل عمود بالحقل المناسب ({body.length} سطر):</p>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>{Array.from({ length: width }, (_, i) => (
                  <TableHead key={i}>
                    <select className={selectCls} value={map[i]} onChange={(e) => setMap(map.map((m, j) => (j === i ? (e.target.value as Field) : m)))}>
                      <option value="">— تجاهل —</option>{Object.entries(FIELDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    {hasHeader && <div className="mt-1 text-xs">{rows[0]?.[i]}</div>}
                  </TableHead>
                ))}</TableRow></TableHeader>
                <TableBody>{body.slice(0, 8).map((r, i) => <TableRow key={i}>{Array.from({ length: width }, (_, j) => <TableCell key={j} className="text-xs">{r[j]}</TableCell>)}</TableRow>)}</TableBody>
              </Table>
            </div>
            <div className="flex gap-2"><Button onClick={analyze}>تحليل ومعاينة</Button><Button variant="outline" onClick={reset}>ملف آخر</Button></div>
          </div>
        )}

        {drafts && (
          <div className="space-y-3">
            <p className="text-sm">{drafts.length} طلب — صالح: <b>{valid.length}</b> — به أخطاء: <b className="text-destructive">{drafts.length - valid.length}</b></p>
            {drafts.map((d, i) => {
              const e = errs(d);
              const total = d.items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unit_price || 0), 0);
              return (
                <div key={d.key} className={`space-y-2 rounded-md border p-3 ${e.length ? "border-destructive" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><b>{d.label}</b><span>{fmtEGP(total)}</span></div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="grid grid-cols-2 gap-1"><div><Label className="text-xs">اسم العميل</Label><Input value={d.custName} onChange={(ev) => upd(i, { custName: ev.target.value })} /></div>
                      <div><Label className="text-xs">الهاتف</Label><Input dir="ltr" value={d.custPhone} onChange={(ev) => upd(i, { custPhone: ev.target.value })} /></div></div>
                    <div><Label className="text-xs">المنطقة {d.zoneRaw && `(${d.zoneRaw})`}</Label>
                      <select className={selectCls} value={d.zone} onChange={(ev) => upd(i, { zone: ev.target.value })}>
                        <option value="">اختار</option>{(zones ?? []).filter((z) => z.is_active).map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                      </select>{d.zoneNote && <span className="text-xs text-muted-foreground">{d.zoneNote}</span>}</div>
                    <div><Label className="text-xs">العنوان</Label><Input value={d.address} onChange={(ev) => upd(i, { address: ev.target.value })} /></div>
                  </div>
                  {d.items.map((it, k) => (
                    <div key={k} className="grid grid-cols-[1fr_5rem_6rem] gap-2">
                      <div><select className={selectCls} value={it.product_id} onChange={(ev) => { const p = prods?.find((x) => x.id === ev.target.value); updItem(i, k, { product_id: ev.target.value, note: "", unit_price: it.unit_price || String(p?.sale_price ?? "") }); }}>
                        <option value="">{it.raw ? `غير معروف: ${it.raw}` : "اختار المنتج"}</option>{(prods ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>{it.note && <span className="text-xs text-muted-foreground">{it.note}</span>}</div>
                      <Input type="number" min={1} value={it.quantity} onChange={(ev) => updItem(i, k, { quantity: ev.target.value })} />
                      <Input type="number" min={0} value={it.unit_price} onChange={(ev) => updItem(i, k, { unit_price: ev.target.value })} />
                    </div>
                  ))}
                  {e.length > 0 && <p className="text-xs text-destructive">{e.join(" · ")}</p>}
                  {d.error && <p className="text-xs text-destructive">فشل الإنشاء: {d.error}</p>}
                </div>
              );
            })}
            <div className="flex gap-2">
              <Button disabled={busy || !drafts.length} onClick={commit}>اعتماد {valid.length} طلب</Button>
              <Button variant="outline" onClick={() => setDrafts(null)}>رجوع للمطابقة</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}


type Batch = { id: string; batch_no: number; source_name: string | null; created_at: string; total_count: number | null; success_count: number | null; failed_count: number | null; failures: unknown };
function ImportHistory({ batches }: { batches: Batch[] }) {
  if (!batches.length) return <p className="text-xs text-muted-foreground">لا توجد دفعات استيراد سابقة.</p>;
  return (
    <div className="space-y-1">
      <Label>سجل دفعات الاستيراد</Label>
      {batches.map((b) => {
        const fails = Array.isArray(b.failures) ? (b.failures as { label?: string; reason?: string }[]) : [];
        return (
          <details key={b.id} className="rounded-md border p-2 text-sm">
            <summary className="cursor-pointer">#{b.batch_no} — {b.source_name ?? "—"} — {new Date(b.created_at).toLocaleString("ar-EG-u-nu-latn")} — الإجمالي {b.total_count ?? 0} · ناجح {b.success_count ?? 0} · فاشل {b.failed_count ?? 0}</summary>
            {fails.length ? <ul className="mt-1 list-disc pr-5 text-xs text-destructive">{fails.map((f, i) => <li key={i}>{f.label}: {f.reason}</li>)}</ul> : <p className="mt-1 text-xs text-muted-foreground">لا توجد أسباب فشل.</p>}
          </details>
        );
      })}
    </div>
  );
}
