import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BENEFICIARY_KINDS } from "@/lib/dafter";

type Kind = keyof typeof BENEFICIARY_KINDS;

// إضافة مستفيد (عميل/جهة) من داخل السياق نفسه بدل صفحة المستفيدين المستقلة
export function PartyQuickAdd({ kinds, onCreated }: { kinds: readonly Kind[]; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "other");
  const [saving, setSaving] = useState(false);

  async function save() {
    const n = name.trim();
    if (!n || n.length > 120) { toast.error("اكتب اسم صحيح"); return; }
    if (phone.trim().length > 30) { toast.error("رقم التليفون طويل"); return; }
    setSaving(true);
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) { setSaving(false); return; }
    const { data, error } = await supabase.from("beneficiaries")
      .insert({ name: n, phone: phone.trim() || null, kind, user_id: u.user.id }).select("id").single();
    setSaving(false);
    if (error || !data) { toast.error("حصلت مشكلة أثناء الإضافة"); return; }
    toast.success(`اتضاف ${BENEFICIARY_KINDS[kind]}`);
    await qc.invalidateQueries({ queryKey: ["beneficiaries"] });
    onCreated(data.id);
    setName(""); setPhone(""); setOpen(false);
  }

  return (
    <>
      <Button type="button" variant="outline" size="icon" onClick={() => { setKind(kinds[0] ?? "other"); setOpen(true); }} title="إضافة جديد">
        <Plus className="h-4 w-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>إضافة {BENEFICIARY_KINDS[kind]}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>الاسم</Label><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus /></div>
            <div><Label>التليفون</Label><Input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" maxLength={30} /></div>
            {kinds.length > 1 && (
              <div><Label>النوع</Label>
                <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  {kinds.map((k) => <option key={k} value={k}>{BENEFICIARY_KINDS[k]}</option>)}
                </select></div>
            )}
            <Button className="w-full" onClick={save} disabled={saving}>{saving ? "جاري الحفظ..." : "حفظ"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
