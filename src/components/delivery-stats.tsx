import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fmtEGP } from "@/lib/dafter";
import { Link } from "@tanstack/react-router";

// إحصائيات الطلبات والمناديب — تُقرأ مباشرة من orders و agent_ledger و inventory_effects (مصدر الحقيقة)
const fmtN = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn").format(n);

export function DeliveryStats({ since }: { since: Date | null }) {
  const { data, error } = useQuery({
    queryKey: ["delivery-stats", since?.toISOString() ?? "all"],
    queryFn: async () => {
      let oq = supabase.from("orders").select("status, return_state, is_postponed, total_amount, settlement_status").limit(10000);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let lq = (supabase as any).from("agent_ledger").select("entry_type, amount, gross_amount, shipping_amount").is("superseded_at", null).limit(20000);
      let cq = supabase.from("agent_closings").select("settled_amount, total_due, remaining_balance").limit(10000);
      if (since) { oq = oq.gte("occurred_at", since.toISOString()); lq = lq.gte("occurred_at", since.toISOString()); cq = cq.gte("occurred_at", since.toISOString()); }
      let rq = supabase.from("order_returns").select("source, receipt_status, return_value").limit(20000);
      if (since) rq = rq.gte("occurred_at", since.toISOString());
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let sq = (supabase as any).from("shipping_costs").select("normal_shipping, sender_shipping").limit(20000);
      if (since) sq = sq.gte("occurred_at", since.toISOString());
      const [o, l, all, inv, cl, rt, sc, ag, pr] = await Promise.all([
        oq, lq,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any).from("agent_balances").select("agent_id, balance"),
        supabase.from("inventory_effects").select("agent_id, product_id, quantity_delta, total_cost, direction").eq("location", "agent_custody").limit(20000),
        cq, rq, sq,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any).from("agents").select("id, name").order("name"),
        supabase.from("products").select("id, name"),
      ]);
      for (const r of [o, l, all, inv, cl, rt, sc, ag, pr]) if (r.error) throw r.error;
      return { orders: o.data ?? [], ledger: (l.data ?? []) as { entry_type: string; amount: number; gross_amount: number | null; shipping_amount: number | null }[], balances: (all.data ?? []) as { agent_id: string; balance: number }[], agents: (ag.data ?? []) as { id: string; name: string }[], products: (pr.data ?? []) as { id: string; name: string }[], custody: inv.data ?? [], closingRows: cl.data ?? [], closings: (cl.data ?? []).length, returns: (rt.data ?? []) as unknown as { source: string; receipt_status: string; return_value: number }[], ship: (sc.data ?? []) as { normal_shipping: number; sender_shipping: number }[] };
    },
  });
  if (error) return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">تعذر تحميل إحصائيات الطلبات والمناديب: {(error as Error).message}</div>;
  if (!data) return null;

  const ord = data.orders;
  const cnt = (f: (x: (typeof ord)[number]) => boolean) => ord.filter(f).length;
  const custodyQty = data.custody.reduce((s, e) => s + Number(e.quantity_delta || 0), 0);
  const custodyVal = data.custody.reduce((s, e) => s + Math.sign(Number(e.quantity_delta || 0)) * Math.abs(Number(e.total_cost || 0)), 0);
  const agentsBalance = data.balances.reduce((s, e) => s + Number(e.balance || 0), 0);

  const counts: [string, number][] = [
    ["إجمالي الطلبات", ord.filter((x) => x.status !== "cancelled").length],
    ["المسلمة", cnt((x) => x.status === "delivered" || x.status === "partially_delivered")],
    ["المؤجلة", cnt((x) => x.status === "postponed" || x.is_postponed)],
    ["مرتجع كلي", cnt((x) => x.status === "returned_full")],
    ["مرتجع جزئي", cnt((x) => x.status === "returned_partial")],
    ["مرتجع لم يُستلم", cnt((x) => x.return_state === "pending_full" || x.return_state === "pending_partial") + data.returns.filter((r) => r.receipt_status === "pending_receipt").length],
    ["مرتجعات مستلمة", data.returns.filter((r) => r.receipt_status !== "pending_receipt").length],
    ["بعهدة المناديب", cnt((x) => x.status === "received")],
    ["التقفيلات", data.closings],
    ["عمليات مرتجع من العهدة", data.returns.filter((r) => r.source === "custody").length],
    ["عمليات مرتجع بعد التسليم", data.returns.filter((r) => r.source === "delivered").length],
  ];

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-bold">الطلبات والمناديب</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {counts.map(([l, v]) => (
          <div key={l} className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{l}</p>
            <p className="mt-1 text-xl font-bold">{fmtN(v)}</p>
          </div>
        ))}
      </div>
      <AgentsCurrentStatus
        agents={data.agents}
        products={data.products}
        custody={data.custody as { agent_id: string | null; product_id: string; quantity_delta: number; total_cost: number }[]}
        balances={data.balances}
        totals={{ qty: custodyQty, value: custodyVal, balance: agentsBalance }}
      />
    </div>
  );
}

type CustodyRow = { agent_id: string | null; product_id: string; quantity_delta: number; total_cost: number };

/** الوضع الحالي لكل مندوب: البضاعة معه حسب المنتج + العهدة بالشراء + صافي الرصيد */
function AgentsCurrentStatus({ agents, products, custody, balances, totals }: {
  agents: { id: string; name: string }[];
  products: { id: string; name: string }[];
  custody: CustodyRow[];
  balances: { agent_id: string; balance: number }[];
  totals: { qty: number; value: number; balance: number };
}) {
  const pname = new Map(products.map((p) => [p.id, p.name]));
  const bal = new Map(balances.map((b) => [b.agent_id, Number(b.balance || 0)]));
  const per = new Map<string, { qty: number; value: number; items: Map<string, number> }>();
  for (const e of custody) {
    if (!e.agent_id) continue;
    const q = Number(e.quantity_delta || 0);
    const g = per.get(e.agent_id) ?? { qty: 0, value: 0, items: new Map() };
    g.qty += q;
    g.value += Math.sign(q) * Math.abs(Number(e.total_cost || 0));
    g.items.set(e.product_id, (g.items.get(e.product_id) ?? 0) + q);
    per.set(e.agent_id, g);
  }
  const rows = agents
    .map((a) => ({ a, g: per.get(a.id), balance: bal.get(a.id) ?? 0 }))
    .filter((r) => (r.g && (r.g.qty !== 0 || r.g.value !== 0)) || r.balance !== 0);
  const balLabel = (v: number) => (v > 0 ? "على المندوب" : v < 0 ? "للمندوب" : "");
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h3 className="text-lg font-bold">الوضع الحالي للمناديب</h3>
        <p className="text-xs text-muted-foreground">
          إجمالي العهدة: {fmtN(totals.qty)} قطعة · {fmtEGP(totals.value)} · صافي الأرصدة: {fmtEGP(Math.abs(totals.balance))} {totals.balance > 0 ? "على المناديب" : totals.balance < 0 ? "للمناديب" : ""}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-3xl border border-dashed bg-card py-8 text-center text-sm text-muted-foreground">لا توجد بضاعة أو أرصدة لدى المناديب حاليًا</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ a, g, balance }) => {
            const items = [...(g?.items ?? new Map<string, number>())].filter(([, q]) => q !== 0);
            return (
              <article key={a.id} className="flex flex-col rounded-3xl border border-border bg-card">
                <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
                  <Link to="/agent/$agentId" params={{ agentId: a.id }} className="truncate font-bold text-secondary hover:text-primary">{a.name}</Link>
                  <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">{fmtN(g?.qty ?? 0)} قطعة</span>
                </div>
                <ul className="flex-1 space-y-1 px-4 py-3 text-sm">
                  {items.length ? items.map(([pid, q]) => (
                    <li key={pid} className="flex justify-between gap-2"><span className="truncate text-muted-foreground">{pname.get(pid) ?? "—"}</span><span className="shrink-0 font-semibold">{fmtN(q)} قطعة</span></li>
                  )) : <li className="text-muted-foreground">لا توجد بضاعة معه</li>}
                </ul>
                <div className="grid grid-cols-2 gap-2 rounded-b-3xl border-t border-border/60 bg-muted/40 px-4 py-3">
                  <div><p className="text-[11px] text-muted-foreground">العهدة بالشراء</p><p className="text-sm font-extrabold text-secondary">{fmtEGP(g?.value ?? 0)}</p></div>
                  <div className="text-end"><p className="text-[11px] text-muted-foreground">صافي الرصيد</p><p className={balance > 0 ? "text-sm font-extrabold text-destructive" : "text-sm font-extrabold text-primary"}>{fmtEGP(Math.abs(balance))} <span className="text-[11px] font-normal text-muted-foreground">{balLabel(balance)}</span></p></div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
