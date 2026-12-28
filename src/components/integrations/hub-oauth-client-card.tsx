import { useEffect, useState } from "react";
import { Check, ChevronDown, Copy, EyeOff, KeyRound, Power, PowerOff, RefreshCw } from "lucide-react";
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
  createIntegrationHubOAuthClientFn,
  listIntegrationHubOAuthClientsFn,
  setIntegrationHubOAuthClientActiveFn,
} from "@/lib/integrations/hub.functions";
import { getIntegrationAppConfig } from "@/lib/integrations/app-registry";

type OAuthClientSummary = Awaited<ReturnType<typeof listIntegrationHubOAuthClientsFn>>[number];

export function HubOAuthClientCard({ appSlug }: { appSlug: string }) {
  const app = getIntegrationAppConfig(appSlug);
  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState<OAuthClientSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyClientId, setBusyClientId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [redirectUri, setRedirectUri] = useState("");
  const [freshSecret, setFreshSecret] = useState<{ clientId: string; clientSecret: string } | null>(
    null,
  );

  useEffect(() => {
    setClients(null);
    setFreshSecret(null);
    setName("");
    setRedirectUri("");
  }, [appSlug]);

  useEffect(() => {
    if (open && clients === null) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, appSlug]);

  async function load() {
    setLoading(true);
    try {
      const data = await listIntegrationHubOAuthClientsFn({ data: { appSlug } });
      setClients(data);
    } catch {
      toast.error("تعذر تحميل عملاء OAuth");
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

	  async function create() {
	    const trimmedName = name.trim();
	    const trimmedRedirectUri = redirectUri.trim();
	    if (!trimmedName || !trimmedRedirectUri) {
	      toast.error("اكتب اسم العميل ورابط العودة");
	      return;
	    }
	    setCreating(true);
	    try {
	      const result = await createIntegrationHubOAuthClientFn({
	        data: { appSlug, name: trimmedName, redirectUri: trimmedRedirectUri },
	      });
	      setFreshSecret(result);
	      setName("");
	      setRedirectUri("");
	      await load();
	    } catch (error) {
	      const message = error instanceof Error ? error.message : "";
	      if (message.includes("missing_app_origin")) {
	        toast.error("أصل التطبيق غير محفوظ بعد. افتح بطاقة الإضافات أدناه واحفظ حقل أصل التطبيق بصيغة https:// أولاً.");
	      } else if (message.includes("integration_client_callback_invalid")) {
	        toast.error("رابط العودة غير صالح: يجب أن يبدأ بـ https:// ويطابق أصل التطبيق المحفوظ بدون # في النهاية.");
	      } else if (message.includes("integration_app_not_found")) {
	        toast.error("التطبيق غير مفعّل في إعدادات الربط.");
	      } else {
	        toast.error("تعذر إنشاء العميل. حاول مرة أخرى.");
	      }
	    } finally {
	      setCreating(false);
	    }
  }

  async function toggleActive(client: OAuthClientSummary) {
    setBusyClientId(client.clientId);
    try {
      await setIntegrationHubOAuthClientActiveFn({
        data: { clientId: client.clientId, isActive: !client.isActive },
      });
      await load();
    } catch {
      toast.error("تعذر تحديث حالة العميل");
    } finally {
      setBusyClientId(null);
    }
  }

  if (!app) return null;
  const appShortName = app.name.split(" ")[0];

  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <CardHeader className={open ? "cursor-pointer border-b px-4 py-3" : "cursor-pointer px-4 py-3"}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="text-base font-semibold text-secondary">
                  عملاء OAuth — {appShortName}
                </CardTitle>
                {open && (
                  <CardDescription className="mt-1 text-sm">
                    عملاء مسجّلون لدى {appShortName} كمزوّد؛ السر يظهر مرة واحدة عند الإنشاء فقط.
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
            <div className="space-y-3">
              <p className="text-sm font-semibold text-secondary">إنشاء عميل جديد</p>
              <div className="space-y-1.5">
                <Label htmlFor={`hub-oauth-client-name-${app.slug}`}>اسم العميل</Label>
                <Input
                  id={`hub-oauth-client-name-${app.slug}`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: تطبيق الجوال"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`hub-oauth-client-redirect-${app.slug}`}>رابط العودة (redirect_uri)</Label>
                <Input
                  id={`hub-oauth-client-redirect-${app.slug}`}
                  dir="ltr"
                  value={redirectUri}
                  onChange={(e) => setRedirectUri(e.target.value)}
                  placeholder="https://…/oauth/callback"
                />
              </div>
              <Button type="button" onClick={() => void create()} disabled={creating}>
                <KeyRound className="h-4 w-4" /> {creating ? "جارٍ الإنشاء…" : "إنشاء عميل"}
              </Button>
            </div>

            {freshSecret && (
              <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                <p className="text-sm font-semibold text-primary">
                  بيانات العميل الجديد — انسخها الآن، سر العميل لن يظهر مرة أخرى
                </p>
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">معرّف العميل (client_id)</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code dir="ltr" className="break-all font-mono text-sm">
                      {freshSecret.clientId}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copyText(freshSecret.clientId, "تم نسخ معرّف العميل")}
                    >
                      <Copy className="h-3.5 w-3.5" /> نسخ
                    </Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">سر العميل (client_secret)</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code dir="ltr" className="break-all font-mono text-sm">
                      {freshSecret.clientSecret}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copyText(freshSecret.clientSecret, "تم نسخ سر العميل")}
                    >
                      <Copy className="h-3.5 w-3.5" /> نسخ
                    </Button>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setFreshSecret(null)}
                >
                  <EyeOff className="h-3.5 w-3.5" /> إخفاء وإغلاق
                </Button>
              </div>
            )}

            <div className="border-t border-border pt-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-secondary">العملاء المسجّلون</p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => void load()}
                  disabled={loading}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> تحديث
                </Button>
              </div>
              {loading && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}
              {clients !== null && !loading && clients.length === 0 && (
                <p className="text-sm text-muted-foreground">لا توجد عملاء مسجّلون بعد.</p>
              )}
              <div className="divide-y divide-border">
                {(clients ?? []).map((client) => (
                  <div
                    key={client.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-medium text-secondary">
                        {client.name}{" "}
                        <Badge variant={client.isActive ? "secondary" : "outline"}>
                          {client.isActive ? <Check className="h-3 w-3" /> : null}
                          {client.isActive ? "نشط" : "معطّل"}
                        </Badge>
                      </p>
                      <code dir="ltr" className="block break-all font-mono text-xs text-muted-foreground">
                        {client.clientId}
                      </code>
                      {client.redirectUris.map((uri) => (
                        <code
                          key={uri}
                          dir="ltr"
                          className="block break-all font-mono text-xs text-muted-foreground"
                        >
                          {uri}
                        </code>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 px-2.5 text-xs"
                      disabled={busyClientId === client.clientId}
                      onClick={() => void toggleActive(client)}
                    >
                      {client.isActive ? (
                        <>
                          <PowerOff className="h-3.5 w-3.5" /> تعطيل
                        </>
                      ) : (
                        <>
                          <Power className="h-3.5 w-3.5" /> تفعيل
                        </>
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
