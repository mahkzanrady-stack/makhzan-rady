/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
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
import { MobileCards, CardItem, CardHead, CardField } from "@/components/data-cards";
import { Label } from "@/components/ui/label";
import { Pencil, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { BENEFICIARY_KINDS, fmtEGP } from "@/lib/dafter";

export const Route = createFileRoute("/_authenticated/suppliers")({
  head: () => ({
    meta: [
      { title: "الموردون | dafter" },
      {
        name: "description",
        content: "إدارة الموردين: المشتريات، المرتجعات، المدفوعات، والمستحقات.",
      },
      { property: "og:title", content: "الموردون | dafter" },
      {
        property: "og:description",
        content: "إدارة الموردين: المشتريات، المرتجعات، المدفوعات، والمستحقات.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SuppliersPage,
});

type Kind = keyof typeof BENEFICIARY_KINDS;

type BeneficiaryRow = {
  id: string;
  name: string;
  kind: Kind;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  modrator_merchant_id?: string | null;
};

function SuppliersPage() {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<BeneficiaryRow | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("supplier");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [modratorMerchantId, setModratorMerchantId] = useState("");
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();

  const { data: rows } = useQuery({
    queryKey: ["beneficiaries", "suppliers"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("beneficiaries")
        .select("id, name, kind, phone, notes, is_active, modrator_merchant_id")
        .eq("kind", "supplier")
        .order("name");
      if (error) throw error;
      return (data ?? []) as BeneficiaryRow[];
    },
  });

  // أرصدة الأطراف من آثار العمليات الفعلية (party_effects) — لا حساب يدوي
  const { data: partyEffects } = useQuery({
    queryKey: ["party_effects", "beneficiaries"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("party_effects")
        .select("beneficiary_id, kind, amount_delta")
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as { beneficiary_id: string; kind: string; amount_delta: number }[];
    },
  });

  const { data: orderCounts } = useQuery({
    queryKey: ["supplier_order_counts"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("orders")
        .select("merchant_id")
        .not("merchant_id", "is", null)
        .limit(10000);
      if (error) throw error;
      const counts = new Map<string, number>();
      for (const row of data ?? [])
        counts.set(row.merchant_id, (counts.get(row.merchant_id) ?? 0) + 1);
      return counts;
    },
  });

  const balances = new Map<string, number>();
  for (const e of partyEffects ?? []) {
    const signed =
      e.kind === "supplier_payable" ? -Number(e.amount_delta || 0) : Number(e.amount_delta || 0);
    balances.set(e.beneficiary_id, (balances.get(e.beneficiary_id) ?? 0) + signed);
  }

  const filtered = (rows ?? []).filter((b) => {
    if (!search.trim()) return true;
    const q = search.trim();
    return `${b.name} ${b.phone ?? ""} ${BENEFICIARY_KINDS[b.kind]}`.includes(q);
  });

  function openAdd() {
    setEditing(null);
    setName("");
    setKind("supplier");
    setPhone("");
    setNotes("");
    setModratorMerchantId("");
    setOpen(true);
  }

  function openEdit(b: BeneficiaryRow) {
    setEditing(b);
    setName(b.name);
    setKind(b.kind);
    setPhone(b.phone ?? "");
    setNotes(b.notes ?? "");
    setModratorMerchantId(b.modrator_merchant_id ?? "");
    setOpen(true);
  }

  async function save() {
    if (!name.trim()) {
      toast.error("اكتب اسم المورد");
      return;
    }
    setSaving(true);
    if (editing) {
      const { error } = await (supabase as any)
        .from("beneficiaries")
        .update({
          name: name.trim(),
          kind,
          phone: phone.trim() || null,
          notes: notes.trim() || null,
          modrator_merchant_id: modratorMerchantId.trim() || null,
        })
        .eq("id", editing.id);
      setSaving(false);
      if (error) {
        toast.error("حصلت مشكلة أثناء التعديل");
        return;
      }
      toast.success("اتعدل المورد");
    } else {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) {
        setSaving(false);
        return;
      }
      const { error } = await (supabase as any).from("beneficiaries").insert({
        user_id: userData.user.id,
        name: name.trim(),
        kind,
        phone: phone.trim() || null,
        notes: notes.trim() || null,
        modrator_merchant_id: modratorMerchantId.trim() || null,
      });
      setSaving(false);
      if (error) {
        toast.error("حصلت مشكلة أثناء الإضافة");
        return;
      }
      toast.success("اتضاف المورد");
    }
    setOpen(false);
    await queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
  }

  async function toggleActive(b: BeneficiaryRow) {
    const { error } = await supabase
      .from("beneficiaries")
      .update({ is_active: !b.is_active })
      .eq("id", b.id);
    if (error) {
      toast.error("حصلت مشكلة");
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">الموردين</h2>
        <Button onClick={openAdd}>
          <Plus className="ml-2 h-4 w-4" />
          مورد جديد
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pr-9"
          placeholder="ابحث بالاسم أو التليفون أو النوع..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <Card>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              لا يوجد موردين — اضغط «مورد جديد» للبدء
            </p>
          ) : (
            <MobileCards>
              {filtered.map((b) => {
                const bal = balances.get(b.id) ?? 0;
                return (
                  <CardItem key={b.id}>
                    <CardHead
                      title={
                        <Link
                          to="/supplier/$supplierId"
                          params={{ supplierId: b.id }}
                          className="hover:underline"
                        >
                          {b.name}
                        </Link>
                      }
                      subtitle={<span dir="ltr">{b.id.slice(0, 8)}</span>}
                      trailing={
                        <Button variant="ghost" size="icon" onClick={() => openEdit(b)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      }
                    />
                    <CardField label="النوع">{BENEFICIARY_KINDS[b.kind]}</CardField>
                    <CardField label="الرصيد">
                      {Math.abs(bal) < 0.005 ? (
                        <span className="text-muted-foreground">صفر</span>
                      ) : (
                        <span className={bal > 0 ? "text-chart-2" : "text-destructive"}>
                          {bal > 0 ? "عليه " : "ليه "}
                          {fmtEGP(Math.abs(bal))}
                        </span>
                      )}
                    </CardField>
                    <CardField label="التليفون">
                      <span dir="ltr">{b.phone ?? "—"}</span>
                    </CardField>
                    <CardField label="عدد الطلبات">
                      <a
                        className="font-bold text-primary hover:underline"
                        href={`/orders?merchant_id=${encodeURIComponent(b.id)}`}
                      >
                        {orderCounts?.get(b.id) ?? 0}
                      </a>
                    </CardField>
                    {b.modrator_merchant_id ? (
                      <CardField label="معرف Modrator">
                        <span dir="ltr">{b.modrator_merchant_id}</span>
                      </CardField>
                    ) : null}
                    <CardField label="الحالة">
                      <button
                        onClick={() => toggleActive(b)}
                        className={
                          b.is_active ? "text-chart-2 text-sm" : "text-muted-foreground text-sm"
                        }
                      >
                        {b.is_active ? "فعّال" : "موقوف"}
                      </button>
                    </CardField>
                  </CardItem>
                );
              })}
            </MobileCards>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "تعديل مورد" : "مورد جديد"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>الاسم</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>النوع</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as Kind)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(BENEFICIARY_KINDS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>التليفون (اختياري)</Label>
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                dir="ltr"
                className="text-left"
              />
            </div>
            <div className="space-y-1.5">
              <Label>ملاحظات (اختياري)</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
            <div className="space-y-1.5">
              <Label>معرف التاجر في Modrator (اختياري)</Label>
              <Input
                value={modratorMerchantId}
                onChange={(e) => setModratorMerchantId(e.target.value)}
                dir="ltr"
                className="text-left"
              />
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
