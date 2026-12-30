import { useEffect, useState } from "react";
import { Check, ChevronDown, Eye, EyeOff, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteIntegrationHubExternalSecretFn,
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

  useEffect(() => {
    if (open && !settings) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, appSlug]);

  async function load() {
    try {
      const data = await getIntegrationHubSettingsFn({ data: { appSlug } });
      setSettings(data);
    } catch {
      toast.error("تعذر تحميل حالة الحقول");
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
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const invalidName = message.startsWith("integration_secret_url_invalid:")
        ? message.slice("integration_secret_url_invalid:".length)
        : "";
      if (invalidName) {
        const field = app?.externalFields.find((item) => item.name === invalidName);
        toast.error(`الرابط غير صالح في الحقل: ${field?.label ?? invalidName}`);
      } else if (message === "integration_vault_upsert_failed") {
        toast.error("تعذر تحديث القيمة في Vault. جرّب حذف القيمة القديمة أولًا.");
      } else {
        toast.error("تعذر حفظ القيم. راجع الحقول التي أدخلت فيها قيمة جديدة.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function remove(name: string) {
    setSaving(true);
    try {
      await deleteIntegrationHubExternalSecretFn({ data: { appSlug, name } });
      setValues((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
      toast.success("تم حذف القيمة");
      await load();
    } catch {
      toast.error("تعذر حذف القيمة من Vault");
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
          <CardHeader className={open ? "cursor-pointer border-b px-4 py-3" : "cursor-pointer px-4 py-3"}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="text-base font-semibold text-secondary">بطاقة الإضافات — {app.name.split(" ")[0]}</CardTitle>
                {open && (
                  <CardDescription className="mt-1 text-sm">
                    قيم تُدخل يدويًا من التطبيق الخارجي وتُحفظ بأمان على الخادم.
                  </CardDescription>
                )}
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
              />
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-4 px-4 pb-4 pt-3">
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
                    {status?.configured && status.source === "vault" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        title="حذف القيمة المحفوظة"
                        onClick={() => void remove(field.name)}
                        disabled={saving}
                      >
                        <Trash2 className="h-4 w-4" />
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
