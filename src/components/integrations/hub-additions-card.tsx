import { useEffect, useState } from "react";
import { Check, ChevronDown, Eye, EyeOff, KeyRound, Save } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  generateIntegrationHubSecretFn,
  getIntegrationHubSettingsFn,
  saveIntegrationHubExternalSecretsFn,
} from "@/lib/integrations/hub.functions";
import { getIntegrationAppConfig } from "@/lib/integrations/app-registry";

type HubSettings = Awaited<ReturnType<typeof getIntegrationHubSettingsFn>>;

function sourceLabel(secret: HubSettings["secrets"][number] | undefined): string {
  if (!secret) return "غير مضبوط";
  if (secret.source === "vault") return "مضبوط في Vault";
  if (secret.source === "env") return "مضبوط في البيئة";
  return "غير مضبوط";
}

export function HubAdditionsCard({ appSlug }: { appSlug: string }) {
  const app = getIntegrationAppConfig(appSlug);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<HubSettings | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValues({});
    setSettings(null);
  }, [appSlug]);

  async function load() {
    try {
      const data = await getIntegrationHubSettingsFn({ data: { appSlug } });
      setSettings(data);
    } catch {
      toast.error("تعذر تحميل حالة الحقول");
    }
  }

  const [generatingDispatch, setGeneratingDispatch] = useState(false);

  async function generateDispatchSecret() {
    if (!window.confirm("سيتم توليد رمز إرسال عشوائي جديد وحفظه. هل تريد المتابعة؟")) return;
    setGeneratingDispatch(true);
    try {
      const result = await generateIntegrationHubSecretFn({
        data: { appSlug, name: "SYSTEM_DISPATCH_SECRET" },
      });
      toast.success("تم توليد رمز الإرسال وحفظه");
      setValues((prev) => ({ ...prev, SYSTEM_DISPATCH_SECRET: result.value }));
      await load();
    } catch {
      toast.error("تعذر توليد رمز الإرسال");
    } finally {
      setGeneratingDispatch(false);
    }
  }

  async function save() {
    const nonEmpty = Object.fromEntries(
      Object.entries(values).filter(([, v]) => v.trim() !== ""),
    );
    if (Object.keys(nonEmpty).length === 0) {
      toast.error("اكتب قيمة واحدة على الأقل");
      return;
    }
    setSaving(true);
    try {
      await saveIntegrationHubExternalSecretsFn({ data: { appSlug, values: nonEmpty } });
      toast.success("تم حفظ القيم");
      setValues({});
      await load();
    } catch {
      toast.error("تعذر حفظ القيم. تأكد من صحة الروابط");
    } finally {
      setSaving(false);
    }
  }

  if (!app) return null;

  const statusByName = new Map((settings?.secrets ?? []).map((s) => [s.name, s]));

  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-lg">بطاقة الإضافات — {app.name}</CardTitle>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
              />
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-4">
            {app.externalFields.map((field) => {
              const status = statusByName.get(field.name);
              const isPassword = field.type === "password";
              const shown = visiblePasswords[field.name] ?? false;
              return (
                <div key={field.name} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={`hub-add-${field.name}`}>
                      {field.label}{" "}
                      <code dir="ltr" className="font-mono text-xs">
                        {field.name}
                      </code>
                    </Label>
                    <Badge variant={status?.configured ? "secondary" : "outline"}>
                      {status?.configured ? <Check className="h-3 w-3" /> : null}
                      {sourceLabel(status)}
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      id={`hub-add-${field.name}`}
                      dir="ltr"
                      type={isPassword && !shown ? "password" : "text"}
                      autoComplete="off"
                      placeholder={status?.configured ? "مضبوط — اكتب قيمة جديدة للاستبدال" : ""}
                      value={values[field.name] ?? ""}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                    />
                    {field.name === "SYSTEM_DISPATCH_SECRET" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={generatingDispatch}
                        onClick={() => void generateDispatchSecret()}
                      >
                        <KeyRound className="h-3.5 w-3.5" /> توليد عشوائي
                      </Button>
                    )}
                    {isPassword && (
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        title={shown ? "إخفاء" : "إظهار"}
                        onClick={() =>
                          setVisiblePasswords((prev) => ({
                            ...prev,
                            [field.name]: !(prev[field.name] ?? false),
                          }))
                        }
                      >
                        {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    )}
                  </div>
                  {field.name === "SYSTEM_DISPATCH_SECRET" && (
                    <p className="text-xs text-muted-foreground">
                      اكتب الرمز يدويًا هنا، أو اضغط «توليد عشوائي» ثم احفظ. نفس الرمز يُرسَل من التطبيق الآخر.
                    </p>
                  )}
                </div>
              );
            })}

            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void save()} disabled={saving}>
                <Save className="h-4 w-4" /> {saving ? "جارٍ الحفظ…" : "حفظ"}
              </Button>
              <Button type="button" variant="outline" onClick={() => void load()}>
                تحديث حالة الحقول
              </Button>
            </div>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
