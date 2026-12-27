import { useEffect, useState } from "react";
import { Check, ChevronDown, Copy, EyeOff, KeyRound, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  generateIntegrationHubSecretFn,
  getIntegrationHubSettingsFn,
} from "@/lib/integrations/hub.functions";
import { getIntegrationAppConfig } from "@/lib/integrations/app-registry";

type HubSettings = Awaited<ReturnType<typeof getIntegrationHubSettingsFn>>;

function sourceLabel(secret: HubSettings["secrets"][number]): string {
  if (secret.source === "vault") return "مضبوط في Vault";
  if (secret.source === "env") return "مضبوط في البيئة";
  return "غير مضبوط";
}

export function HubExtractionCard({ appSlug }: { appSlug: string }) {
  const app = getIntegrationAppConfig(appSlug);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<HubSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [freshValue, setFreshValue] = useState<{ name: string; value: string } | null>(null);

  useEffect(() => {
    setFreshValue(null);
    setSettings(null);
  }, [appSlug]);

  useEffect(() => {
    if (open && !settings) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, appSlug]);

  async function load() {
    setLoading(true);
    try {
      const data = await getIntegrationHubSettingsFn({ data: { appSlug } });
      setSettings(data);
    } catch {
      toast.error("تعذر تحميل إعدادات التطبيق");
    } finally {
      setLoading(false);
    }
  }

  async function copyText(text: string, doneMessage: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(doneMessage);
    } catch {
      toast.error("تعذر النسخ");
    }
  }

  async function generate(name: string, configured: boolean) {
    if (configured && !window.confirm("سيتم استبدال الرمز الحالي. هل تريد المتابعة؟")) return;
    setBusyName(name);
    try {
      const result = await generateIntegrationHubSecretFn({ data: { appSlug, name } });
      setFreshValue({ name: result.name, value: result.value });
      await load();
    } catch {
      toast.error("تعذر توليد الرمز");
    } finally {
      setBusyName(null);
    }
  }

  if (!app) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const urls = settings?.urls ?? app.deriveUrls(origin);
  const generatedSecrets = (settings?.secrets ?? []).filter((s: HubSettings["secrets"][number]) => s.kind === "generated");

  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>الاستخراج</CardTitle>
                <CardDescription>
                  الروابط التلقائية والرموز المولّدة داخليًا لهذا التطبيق.
                </CardDescription>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
              />
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-5">
            {loading && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}

            <div className="space-y-2">
              <p className="text-sm font-semibold">روابط هذا النظام</p>
              {Object.entries(urls).map(([key, value]) => (
                <div
                  key={key}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-3"
                >
                  <span className="min-w-28 text-xs font-medium">{key}</span>
                  <code dir="ltr" className="flex-1 break-all font-mono text-xs">
                    {value}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyText(value, "تم نسخ الرابط")}
                  >
                    <Copy className="h-3.5 w-3.5" /> نسخ
                  </Button>
                </div>
              ))}
            </div>

            <div className="space-y-3">
              <p className="text-sm font-semibold">الرموز المولّدة داخليًا</p>
              {generatedSecrets.length === 0 && !loading && (
                <Button type="button" variant="outline" onClick={() => void load()}>
                  تحميل حالة الرموز
                </Button>
              )}
              {generatedSecrets.map((secret) => (
                <div
                  key={secret.name}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                >
                  <div className="space-y-1">
                    <code dir="ltr" className="font-mono text-xs">
                      {secret.name}
                    </code>
                    <div>
                      <Badge variant={secret.configured ? "secondary" : "outline"}>
                        {secret.configured ? <Check className="h-3 w-3" /> : null}
                        {sourceLabel(secret)}
                      </Badge>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyName === secret.name}
                    onClick={() => void generate(secret.name, secret.configured)}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {secret.configured ? "إعادة توليد" : "توليد رمز"}
                  </Button>
                </div>
              ))}
            </div>

            {freshValue && (
              <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                <p className="text-sm font-semibold text-primary">
                  الرمز الجديد — انسخه الآن، لن يظهر مرة أخرى
                </p>
                <code dir="ltr" className="block break-all font-mono text-sm">
                  {freshValue.value}
                </code>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void copyText(freshValue.value, "تم نسخ الرمز")}
                  >
                    <Copy className="h-3.5 w-3.5" /> نسخ الرمز
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setFreshValue(null)}
                  >
                    <EyeOff className="h-3.5 w-3.5" /> إخفاء
                  </Button>
                </div>
              </div>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className="h-3.5 w-3.5" /> تحديث الحالة
            </Button>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
