import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, Truck } from "lucide-react";
import { toast } from "sonner";
import { AgentProfileSections } from "@/components/agent-profile-sections";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  selectCls,
  useAgents,
  useOrders,
  useProductNames,
  useRefreshAll,
  type Agent,
} from "@/lib/delivery";

export const Route = createFileRoute("/_authenticated/delivery-agents")({
  head: () => ({
    meta: [
      { title: "مناديب وشركات الشحن | دفتر" },
      {
        name: "description",
        content: "إدارة المناديب وشركات الشحن وعرض الحسابات والطلبات والأسعار والتسويات.",
      },
    ],
  }),
  component: DeliveryAgentsPage,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function useAgentProfileData(agentId: string) {
  return useQuery({
    queryKey: ["delivery-agent-profile", agentId],
    enabled: Boolean(agentId),
    queryFn: async () => {
      const [ledger, rates, closings, items, receiptOrders, returns] = await Promise.all([
        db
          .from("agent_ledger")
          .select("*, agent_payments!agent_ledger_payment_id_fkey(notes)")
          .eq("agent_id", agentId)
          .is("superseded_at", null)
          .order("occurred_at", { ascending: true }),
        db
          .from("shipping_rates")
          .select("*, delivery_zones(name)")
          .eq("agent_id", agentId)
          .order("valid_from", { ascending: false }),
        db
          .from("agent_closings")
          .select("*")
          .eq("agent_id", agentId)
          .order("occurred_at", { ascending: false }),
        db
          .from("order_items")
          .select("id, order_id, product_id, quantity, orders!inner(agent_id)")
          .eq("orders.agent_id", agentId)
          .limit(10000),
        db
          .from("agent_receipt_orders")
          .select(
            "receipt_id, order_id, order_value, pieces, shipping_amount, agent_receipts!inner(agent_id)",
          )
          .eq("agent_receipts.agent_id", agentId)
          .limit(10000),
        db
          .from("order_returns")
          .select("order_id, return_value")
          .eq("agent_id", agentId)
          .order("occurred_at", { ascending: false }),
      ]);

      for (const result of [ledger, rates, closings, items, receiptOrders, returns]) {
        if (result.error) throw result.error;
      }

      return {
        ledger: ledger.data ?? [],
        rates: rates.data ?? [],
        closings: closings.data ?? [],
        items: items.data ?? [],
        receiptOrders: receiptOrders.data ?? [],
        returns: returns.data ?? [],
      };
    },
  });
}

function DeliveryAgentsPage() {
  const { data: agents, isLoading: isLoadingAgents, error: agentsError } = useAgents();
  const { data: orders, error: ordersError } = useOrders();
  const { data: products } = useProductNames();
  const refresh = useRefreshAll();
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [agentDialog, setAgentDialog] = useState<Partial<Agent> | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!agents) return;
    if (!selectedAgentId || !agents.some((agent) => agent.id === selectedAgentId)) {
      setSelectedAgentId(agents.find((agent) => agent.is_active)?.id ?? agents[0]?.id ?? "");
    }
  }, [agents, selectedAgentId]);

  const selectedAgent = agents?.find((agent) => agent.id === selectedAgentId);
  const {
    data: profileData,
    isLoading: isLoadingProfile,
    error: profileError,
  } = useAgentProfileData(selectedAgentId);

  const agentOrders = useMemo(
    () => (orders ?? []).filter((order) => order.agent_id === selectedAgentId),
    [orders, selectedAgentId],
  );

  const profileOrders = agentOrders.map((order) => {
    const orderLedger = (profileData?.ledger ?? []).filter(
      (entry: { order_id: string | null }) => entry.order_id === order.id,
    );
    const lastMove = [
      (order as typeof order & { updated_at?: string }).updated_at,
      ...orderLedger.map((entry: { occurred_at: string }) => entry.occurred_at),
    ]
      .filter(Boolean)
      .sort()
      .pop();

    return {
      ...order,
      products: (profileData?.items ?? [])
        .filter((item: { order_id: string }) => item.order_id === order.id)
        .map(
          (item: { product_id: string; quantity: number }) =>
            `${products?.get(item.product_id)?.name ?? item.product_id} × ${item.quantity}`,
        )
        .join("، "),
      shipping: (profileData?.receiptOrders ?? [])
        .filter((receipt: { order_id: string }) => receipt.order_id === order.id)
        .reduce(
          (sum: number, receipt: { shipping_amount: number }) =>
            sum + Number(receipt.shipping_amount),
          0,
        ),
      net: orderLedger
        .filter((entry: { entry_type: string }) => entry.entry_type === "delivery_net")
        .reduce((sum: number, entry: { amount: number }) => sum + Number(entry.amount), 0),
      paid: -orderLedger
        .filter((entry: { entry_type: string }) => entry.entry_type === "payment_in")
        .reduce((sum: number, entry: { amount: number }) => sum + Number(entry.amount), 0),
      remaining: orderLedger.reduce(
        (sum: number, entry: { amount: number }) => sum + Number(entry.amount),
        0,
      ),
      returned: (profileData?.returns ?? [])
        .filter((row: { order_id: string }) => row.order_id === order.id)
        .reduce((sum: number, row: { return_value: number }) => sum + Number(row.return_value), 0),
      last_move: lastMove,
    };
  });

  function openCreateDialog() {
    setAgentDialog({ kind: "individual", is_active: true });
  }

  function openEditDialog() {
    if (!selectedAgent) return;
    setAgentDialog({ ...selectedAgent });
  }

  async function saveAgent() {
    const agent = agentDialog;
    if (!agent) return;
    if (!agent.name?.trim()) {
      toast.error("اكتب اسم المندوب أو الشركة");
      return;
    }

    setBusy(true);
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) {
        toast.error("تعذر تحديد المستخدم");
        return;
      }

      const row = {
        name: agent.name.trim(),
        kind: agent.kind ?? "individual",
        phone: agent.phone?.trim() || null,
        notes: agent.notes?.trim() || null,
        is_active: agent.is_active ?? true,
      };

      if (agent.id) {
        const { error } = await db.from("agents").update(row).eq("id", agent.id);
        if (error) {
          toast.error(error.message);
          return;
        }
        toast.success("تم تحديث بيانات المندوب");
      } else {
        const { data, error } = await db
          .from("agents")
          .insert({ ...row, user_id: userData.user.id })
          .select("id")
          .single();
        if (error) {
          toast.error(error.message);
          return;
        }
        if (data?.id) setSelectedAgentId(data.id);
        toast.success("تمت إضافة المندوب");
      }

      setAgentDialog(null);
      refresh();
    } catch {
      toast.error("تعذر حفظ بيانات المندوب");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5" dir="rtl">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Truck className="size-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">مناديب وشركات الشحن</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              اختر المندوب لعرض ملفه وطلباته وتسوياته وأسعار الشحن.
            </p>
          </div>
        </div>
        <Button onClick={openCreateDialog}>
          <Plus className="ml-1 size-4" /> إضافة مندوب/شركة شحن جديدة
        </Button>
      </header>

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-2">
            <Label htmlFor="delivery-agent-select">اختيار المندوب أو شركة الشحن</Label>
            <select
              id="delivery-agent-select"
              className={selectCls}
              value={selectedAgentId}
              onChange={(event) => setSelectedAgentId(event.target.value)}
              disabled={isLoadingAgents || !agents?.length}
            >
              {!agents?.length && <option value="">لا يوجد مناديب مسجلون</option>}
              {(agents ?? []).map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name} {agent.is_active ? "— نشط" : "— موقوف"}
                </option>
              ))}
            </select>
          </div>
          <Button variant="outline" disabled={!selectedAgent} onClick={openEditDialog}>
            تعديل بيانات المندوب
          </Button>
        </CardContent>
      </Card>

      {agentsError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          تعذر تحميل قائمة المناديب: {agentsError.message}
        </p>
      )}
      {ordersError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          تعذر تحميل الطلبات: {ordersError.message}
        </p>
      )}
      {profileError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          تعذر تحميل تفاصيل الحساب: {profileError.message}
        </p>
      )}

      {isLoadingAgents ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            جارٍ تحميل المناديب…
          </CardContent>
        </Card>
      ) : selectedAgent ? (
        isLoadingProfile ? (
          <Card>
            <CardContent className="p-8 text-center text-sm text-muted-foreground">
              جارٍ تحميل حساب المندوب…
            </CardContent>
          </Card>
        ) : (
          <AgentProfileSections
            agent={selectedAgent}
            orders={profileOrders}
            rates={profileData?.rates ?? []}
            ledger={profileData?.ledger ?? []}
            closings={profileData?.closings ?? []}
          />
        )
      ) : (
        <Card>
          <CardContent className="space-y-3 p-8 text-center">
            <p className="font-semibold">لا يوجد مندوب أو شركة شحن بعد</p>
            <p className="text-sm text-muted-foreground">
              أضف مندوبًا جديدًا لعرض ملفه وإدارة حسابه هنا.
            </p>
            <Button onClick={openCreateDialog}>
              <Plus className="ml-1 size-4" /> إضافة مندوب
            </Button>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!agentDialog} onOpenChange={(open) => !open && setAgentDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {agentDialog?.id ? "تعديل بيانات المندوب" : "إضافة مندوب/شركة شحن"}
            </DialogTitle>
          </DialogHeader>
          {agentDialog && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="delivery-agent-name">الاسم</Label>
                <Input
                  id="delivery-agent-name"
                  value={agentDialog.name ?? ""}
                  onChange={(event) => setAgentDialog({ ...agentDialog, name: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="delivery-agent-kind">النوع</Label>
                <select
                  id="delivery-agent-kind"
                  className={selectCls}
                  value={agentDialog.kind ?? "individual"}
                  onChange={(event) => setAgentDialog({ ...agentDialog, kind: event.target.value })}
                >
                  <option value="individual">مندوب فردي</option>
                  <option value="company">شركة شحن</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="delivery-agent-phone">الهاتف</Label>
                <Input
                  id="delivery-agent-phone"
                  value={agentDialog.phone ?? ""}
                  onChange={(event) =>
                    setAgentDialog({ ...agentDialog, phone: event.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="delivery-agent-notes">ملاحظات</Label>
                <Input
                  id="delivery-agent-notes"
                  value={agentDialog.notes ?? ""}
                  onChange={(event) =>
                    setAgentDialog({ ...agentDialog, notes: event.target.value })
                  }
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={agentDialog.is_active ?? true}
                  onChange={(event) =>
                    setAgentDialog({ ...agentDialog, is_active: event.target.checked })
                  }
                />
                نشط
              </label>
              <Button disabled={busy} onClick={() => void saveAgent()} className="w-full">
                {busy ? "جارٍ الحفظ…" : "حفظ"}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
