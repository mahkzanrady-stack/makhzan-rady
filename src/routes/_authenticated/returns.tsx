import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { orderCopyValue, selectCls, useAgents } from "@/lib/delivery";
import { AgentReturns, ReturnsHistory, type Ret } from "@/components/agent-returns";
import { ListToolbar } from "@/components/data-cards";

export const Route = createFileRoute("/_authenticated/returns")({
  head: () => ({
    meta: [
      { title: "المرتجعات | dafter" },
      { name: "description", content: "تسجيل وعرض مرتجعات المناديب." },
      { property: "og:title", content: "المرتجعات | dafter" },
      { property: "og:description", content: "تسجيل وعرض مرتجعات المناديب." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReturnsPage,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function ReturnsPage() {
  const { data: agents } = useAgents();
  const [agentId, setAgentId] = useState("");
  const [q, setQ] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [agentF, setAgentF] = useState("");
  const [source, setSource] = useState("");
  const [receipt, setReceipt] = useState("");

  const { data: rows, error: rowsError } = useQuery({
    queryKey: ["agent_account", "all", "returns"],
    queryFn: async () => {
      const { data, error } = await db
        .from("order_returns")
        .select("*, orders(order_no, order_reference, beneficiaries!orders_beneficiary_id_fkey(name)), agents(name)")
        .is("voided_at", null)
        .order("occurred_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as (Ret & { agent_id: string })[];
    },
  });

  const filtered = (rows ?? []).filter((r) => {
    if (agentF && r.agent_id !== agentF) return false;
    if (source && r.source !== source) return false;
    if (receipt === "pending" && r.receipt_status !== "pending_receipt") return false;
    if (receipt === "received" && r.receipt_status === "pending_receipt") return false;
    if (q.trim() && !`${r.return_no} ${orderCopyValue(r.orders)} ${r.orders?.order_no ?? ""} ${r.orders?.order_reference ?? ""} ${r.agents?.name ?? ""} ${r.orders?.beneficiaries?.name ?? ""}`.includes(q.trim())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">المرتجعات</h1>

      <section className="space-y-3 rounded-3xl border border-border bg-card p-4">
        <h3 className="text-base font-bold">تسجيل مرتجع جديد</h3>
        <select className={selectCls} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="">اختر المندوب/شركة الشحن</option>
          {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        {agentId && (
          <>
            <Link to="/agent/$agentId" params={{ agentId }} className="text-sm font-semibold text-primary">فتح صفحة المندوب ←</Link>
            <AgentReturns agentId={agentId} history={[]} hideHistory />
          </>
        )}
      </section>

      <div className="space-y-4">
        <h3 className="text-lg font-bold">سجل المرتجعات</h3>
        <ListToolbar
          search={q}
          onSearch={setQ}
          placeholder="بحث برقم المرتجع أو الطلب أو المندوب أو العميل"
          filterCount={[agentF, source, receipt].filter(Boolean).length}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          resultCount={filtered.length}
          onClear={() => { setAgentF(""); setSource(""); setReceipt(""); setQ(""); }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5"><Label>المندوب</Label>
              <select className={selectCls} value={agentF} onChange={(e) => setAgentF(e.target.value)}>
                <option value="">كل المناديب</option>
                {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select></div>
            <div className="space-y-1.5"><Label>المصدر</Label>
              <select className={selectCls} value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">الكل</option><option value="custody">من العهدة</option><option value="delivered">بعد التسليم</option>
              </select></div>
            <div className="space-y-1.5"><Label>الاستلام</Label>
              <select className={selectCls} value={receipt} onChange={(e) => setReceipt(e.target.value)}>
                <option value="">الكل</option><option value="pending">قيد الاستلام</option><option value="received">تم الاستلام</option>
              </select></div>
          </div>
        </ListToolbar>
        {rowsError ? (
          <p role="alert" className="py-8 text-center text-sm text-destructive">
            حدث خطأ أثناء تحميل المرتجعات: {rowsError.message}
          </p>
        ) : !rows ? (
          <p className="py-8 text-center text-sm text-muted-foreground">جاري التحميل...</p>
        ) : (
          <ReturnsHistory rows={filtered} showAgent />
        )}
      </div>
    </div>
  );
}
