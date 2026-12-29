import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { selectCls, useAgents } from "@/lib/delivery";
import { AgentReturns } from "@/components/agent-returns";
import { AgentClosing } from "@/components/agent-closing";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** صفحة انتقالية: نفس مكوّنات صفحة المندوب ونفس الـRPCs، مع اختيار المندوب */
export function AgentPickerPage({ mode }: { mode: "returns" | "closings" }) {
  const { data: agents } = useAgents();
  const [agentId, setAgentId] = useState("");
  const table = mode === "returns" ? "order_returns" : "agent_closings";
  const { data: history } = useQuery({
    queryKey: ["agent_account", agentId, mode],
    enabled: !!agentId,
    queryFn: async () => {
      const q = mode === "returns" ? db.from(table).select("*, orders(order_no, order_reference)") : db.from(table).select("*");
      const { data, error } = await q.eq("agent_id", agentId).order("occurred_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{mode === "returns" ? "المرتجعات" : "التقفيلات"}</h1>
      <p className="text-sm text-muted-foreground">هذه الوظيفة متاحة أيضًا داخل صفحة كل مندوب.</p>
      <select className={selectCls} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
        <option value="">اختر المندوب/شركة الشحن</option>
        {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      {agentId && (
        <>
          <Link to="/agent/$agentId" params={{ agentId }} className="text-sm text-primary">فتح صفحة المندوب ←</Link>
          {mode === "returns"
            ? <AgentReturns agentId={agentId} history={history ?? []} />
            : <AgentClosing agentId={agentId} history={history ?? []} />}
        </>
      )}
    </div>
  );
}
