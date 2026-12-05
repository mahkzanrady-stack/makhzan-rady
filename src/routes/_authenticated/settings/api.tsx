import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Copy, LoaderCircle, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/settings/api")({
  component: ApiSettingsPage,
});

type ApiKey = {
  id: string;
  name: string;
  environment: "test" | "live";
  scopes: string[];
  last_four: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
};
type ApiRequestLog = {
  id: string;
  request_id: string;
  method: string;
  path: string;
  status_code: number;
  duration_ms: number;
  error_code: string | null;
  created_at: string;
};
type ApiWebhook = {
  id: string;
  name: string;
  endpoint_url: string;
  events: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
};
type WebhookDelivery = {
  id: string;
  webhook_id: string;
  event_type: string;
  state: "pending" | "processing" | "succeeded" | "failed";
  attempt_count: number;
  last_status_code: number | null;
  last_error: string | null;
  next_attempt_at: string;
  created_at: string;
  completed_at: string | null;
};
type InboundIntegration = {
  id: string;
  name: string;
  provider: string;
  is_active: boolean;
  accepted_events: string[];
  last_received_at: string | null;
  success_count: number;
  failure_count: number;
};
type InboundEvent = {
  id: string;
  provider_event_id: string;
  event_type: string;
  source_order_id: string | null;
  status: string;
  error_code: string | null;
  error_message: string | null;
  received_at: string;
  processed_at: string | null;
};
type AccessData = {
  workspace_id: string;
  api_enabled: boolean;
  keys: ApiKey[];
  logs: ApiRequestLog[];
  webhooks: ApiWebhook[];
  deliveries: WebhookDelivery[];
  inbound_integration: InboundIntegration | null;
  inbound_events: InboundEvent[];
};
const SCOPES = [
  "orders.read",
  "orders.write",
  "products.read",
  "customers.read",
  "shipments.read",
  "inventory.read",
  "accounting.read",
] as const;
const BASE_URL = `${typeof window !== "undefined" ? window.location.origin : ""}/api/public/v1`;
const WEBHOOK_EVENTS = ["order.created", "order.updated"] as const;

function ApiSettingsPage() {
  const [access, setAccess] = useState<AccessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [environment, setEnvironment] = useState<"test" | "live">("test");
  const [expiresAt, setExpiresAt] = useState("");
  const [scopes, setScopes] = useState<string[]>(["orders.read"]);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [webhookCreateOpen, setWebhookCreateOpen] = useState(false);
  const [editingWebhookId, setEditingWebhookId] = useState<string | null>(null);
  const [webhookName, setWebhookName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState<string[]>(["order.created"]);
  const [webhookEnabled, setWebhookEnabled] = useState(true);
  const [shownWebhookSecret, setShownWebhookSecret] = useState<string | null>(null);
  const [inboundName, setInboundName] = useState("Modulator");
  const [shownInboundSecret, setShownInboundSecret] = useState<string | null>(null);

  const request = useCallback(async (method: string, body?: unknown) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول، سجّل الدخول مجدداً.");
    const response = await fetch("/api/internal/api-access", {
      method,
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(result.error?.message || result.message || "تعذر تنفيذ الطلب");
    return result;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await request("GET");
      setAccess(result.data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحميل إعدادات API");
    } finally {
      setLoading(false);
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);

  async function toggleApi() {
    if (!access) return;
    setBusy(true);
    try {
      const nextValue = !access.api_enabled;
      await request("PATCH", { api_enabled: nextValue });
      await load();
      toast.success("تم تحديث حالة API");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث الحالة");
    } finally {
      setBusy(false);
    }
  }
  async function createKey(event: React.FormEvent) {
    event.preventDefault();
    if (!newName.trim() || !scopes.length) {
      toast.error("أدخل اسم المفتاح واختر صلاحية واحدة على الأقل");
      return;
    }
    setBusy(true);
    try {
      const result = await request("POST", {
        name: newName.trim(),
        environment,
        scopes,
        expires_at: expiresAt ? `${expiresAt}T23:59:59.000Z` : null,
      });
      setShownKey(result.data.key);
      setCreateOpen(false);
      setNewName("");
      setExpiresAt("");
      setScopes(["orders.read"]);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء المفتاح");
    } finally {
      setBusy(false);
    }
  }
  async function revokeKey(id: string) {
    if (!window.confirm("هل تريد إبطال هذا المفتاح؟ لن يمكن استخدامه بعد ذلك.")) return;
    setBusy(true);
    try {
      await request("DELETE", { id });
      await load();
      toast.success("تم إبطال المفتاح");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إبطال المفتاح");
    } finally {
      setBusy(false);
    }
  }
  async function rotateKey(id: string) {
    if (!window.confirm("سيُبطل هذا المفتاح فورًا ويُنشئ بديلًا بنفس الصلاحيات. هل تتابع؟")) return;
    setBusy(true);
    try {
      const result = await request("PATCH", { action: "rotate_key", id });
      setShownKey(result.data.key);
      await load();
      toast.success("تم تدوير المفتاح؛ انسخ القيمة الجديدة الآن");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تدوير المفتاح");
    } finally {
      setBusy(false);
    }
  }
  async function createWebhook(event: React.FormEvent) {
    event.preventDefault();
    if (!webhookName.trim() || !webhookEvents.length) {
      toast.error("أدخل اسمًا واختر حدثًا واحدًا على الأقل");
      return;
    }
    setBusy(true);
    try {
      if (editingWebhookId) {
        await request("PATCH", {
          action: "update_webhook",
          id: editingWebhookId,
          name: webhookName.trim(),
          endpoint_url: webhookUrl.trim(),
          events: webhookEvents,
        });
        await request("PATCH", {
          action: "toggle_webhook",
          id: editingWebhookId,
          is_active: webhookEnabled,
        });
        toast.success("تم تحديث Webhook");
      } else {
        const result = await request("POST", {
          action: "create_webhook",
          name: webhookName.trim(),
          endpoint_url: webhookUrl.trim(),
          events: webhookEvents,
        });
        setShownWebhookSecret(result.data.secret);
        if (!webhookEnabled) {
          await request("PATCH", {
            action: "toggle_webhook",
            id: result.data.id,
            is_active: false,
          });
        }
      }
      setWebhookCreateOpen(false);
      setEditingWebhookId(null);
      setWebhookName("");
      setWebhookUrl("");
      setWebhookEvents(["order.created"]);
      setWebhookEnabled(true);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ Webhook");
    } finally {
      setBusy(false);
    }
  }
  async function updateWebhook(id: string, patch: Record<string, unknown>) {
    setBusy(true);
    try {
      await request("PATCH", { id, ...patch });
      await load();
      toast.success("تم تحديث Webhook");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث Webhook");
    } finally {
      setBusy(false);
    }
  }
  function editWebhook(webhook: ApiWebhook) {
    setEditingWebhookId(webhook.id);
    setWebhookName(webhook.name);
    setWebhookUrl(webhook.endpoint_url);
    setWebhookEvents(webhook.events);
    setWebhookEnabled(webhook.is_active);
    setWebhookCreateOpen(true);
  }
  async function deleteWebhook(id: string) {
    if (!window.confirm("حذف Webhook وسجل تسليماته؟")) return;
    setBusy(true);
    try {
      await request("DELETE", { action: "delete_webhook", id });
      await load();
      toast.success("تم حذف Webhook");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حذف Webhook");
    } finally {
      setBusy(false);
    }
  }
  async function rotateWebhookSecret(id: string) {
    setBusy(true);
    try {
      const result = await request("PATCH", { action: "rotate_webhook_secret", id });
      setShownWebhookSecret(result.data.secret);
      toast.success("تم تدوير السر؛ انسخه الآن");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تدوير السر");
    } finally {
      setBusy(false);
    }
  }
  async function retryDelivery(id: string) {
    setBusy(true);
    try {
      await request("DELETE", { action: "retry_webhook_delivery", id });
      await load();
      toast.success("تمت جدولة إعادة المحاولة");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذرت إعادة المحاولة");
    } finally {
      setBusy(false);
    }
  }
  async function createInbound() {
    setBusy(true);
    try {
      const result = await request("POST", {
        action: "create_inbound",
        name: inboundName.trim() || "Modulator",
      });
      setShownInboundSecret(result.data.secret);
      await load();
      toast.success("تم إنشاء ربط استقبال Modulator؛ انسخ السر الآن");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء الربط");
    } finally {
      setBusy(false);
    }
  }
  async function updateInbound(action: string, extra: Record<string, unknown> = {}) {
    if (!access?.inbound_integration) return;
    setBusy(true);
    try {
      const result = await request("PATCH", {
        action,
        id: access.inbound_integration.id,
        ...extra,
      });
      if (action === "rotate_inbound_secret") setShownInboundSecret(result.data.secret);
      await load();
      toast.success(
        action === "toggle_inbound" ? "تم تحديث حالة الاستقبال" : "تم تدوير السر؛ انسخه الآن",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث الربط");
    } finally {
      setBusy(false);
    }
  }
  async function deleteInbound() {
    if (!access?.inbound_integration || !window.confirm("حذف ربط Modulator وسجل أحداثه؟")) return;
    setBusy(true);
    try {
      await request("DELETE", { action: "delete_inbound", id: access.inbound_integration.id });
      setShownInboundSecret(null);
      await load();
      toast.success("تم حذف الربط");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حذف الربط");
    } finally {
      setBusy(false);
    }
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("تم النسخ");
    } catch {
      toast.error("تعذر النسخ إلى الحافظة");
    }
  }

  return (
    <div dir="rtl" className="mx-auto max-w-3xl space-y-5 pb-4" lang="ar">
      <header className="space-y-1 px-1 text-right">
        <h1 className="text-xl font-bold tracking-tight">الاتصال بالـ API</h1>
        <p className="text-sm text-muted-foreground">
          إدارة الصلاحيات وبيانات الاتصال والأنظمة المرتبطة بحسابك.
        </p>
      </header>
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card py-16 text-muted-foreground">
          <LoaderCircle className="h-5 w-5 animate-spin" /> جارٍ تحميل الإعدادات…
        </div>
      ) : (
        <>
          <Card className="rounded-2xl border shadow-sm">
            <CardHeader className="space-y-2 pb-3 text-right">
              <CardTitle className="text-xl">الصلاحيات</CardTitle>
              <p className="text-sm leading-7 text-muted-foreground">
                أي طلب لصلاحية مغلقة يُرفض تلقائيًا ويُسجّل في الأرشيف.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4 px-1">
                <p className="text-base font-medium">تفعيل الربط</p>
                <Switch
                  checked={!!access?.api_enabled}
                  onCheckedChange={() => void toggleApi()}
                  disabled={busy || !access}
                  aria-label="تفعيل الربط"
                />
              </div>
              <div className="overflow-hidden rounded-xl border">
                {SCOPES.slice(0, 4).map((scope, index) => {
                  const label =
                    scope === "orders.read"
                      ? "قراءة الطلبات"
                      : scope === "orders.write"
                        ? "تحديث حالة الطلبات"
                        : scope === "products.read"
                          ? "قراءة المنتجات والأسعار"
                          : "قراءة بيانات العملاء";
                  return (
                    <div
                      key={scope}
                      className={`flex items-center justify-between gap-3 px-4 py-4 text-sm ${index ? "border-t" : ""}`}
                    >
                      <Switch
                        checked={scopes.includes(scope)}
                        onCheckedChange={(checked) =>
                          setScopes((current) =>
                            checked
                              ? [...new Set([...current, scope])]
                              : current.filter((item) => item !== scope),
                          )
                        }
                        disabled={busy}
                        aria-label={label}
                      />
                      <span className="font-medium">{label}</span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
          <Card className="overflow-hidden rounded-2xl border-2 shadow-sm">
            <CardHeader className="pb-3 text-right">
              <CardTitle className="text-lg">بيانات الـ API وعوامل الأمان</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="api-base-url" className="text-xs">
                  الرابط الأساسي
                </Label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-10 w-10 shrink-0 rounded-xl"
                    aria-label="نسخ الرابط الأساسي"
                    onClick={() =>
                      void copy(`${BASE_URL}/${access?.workspace_id ?? "workspace_id"}`)
                    }
                  >
                    <Copy className="h-5 w-5" />
                  </Button>
                  <code
                    id="api-base-url"
                    dir="ltr"
                    className="flex h-12 min-w-0 flex-1 items-center overflow-hidden rounded-xl border bg-muted/40 px-4 text-left text-sm"
                  >
                    {BASE_URL}/{access?.workspace_id ?? "workspace_id"}
                  </code>
                </div>
                <p className="text-xs leading-5 text-muted-foreground" dir="ltr">
                  GET /orders · GET /orders/:id · POST /orders/:id/status · GET /catalog · GET
                  /customers
                </p>
              </div>

              <div className="rounded-xl bg-muted/40 p-4 text-sm leading-7">
                <p>
                  <span className="font-semibold">المصادقة:</span> استخدم
                  <code dir="ltr" className="mx-1 rounded bg-background px-1.5 py-0.5">
                    Authorization: Bearer &lt;API_KEY&gt;
                  </code>
                  أو ترويسة{" "}
                  <code dir="ltr" className="rounded bg-background px-1.5 py-0.5">
                    x-api-key
                  </code>
                  .
                </p>
                <p className="mt-2 text-muted-foreground">
                  لا تُخزّن قيمة المفتاح في المتصفح أو في مستودع الشفرة، وتظهر القيمة الكاملة مرة
                  واحدة فقط.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs">مفتاح الـ API السري</Label>
                  <div className="flex items-center gap-2">
                    <code
                      dir="ltr"
                      className="flex h-12 min-w-0 flex-1 items-center rounded-xl border bg-muted/40 px-4 text-left text-sm"
                    >
                      {access?.keys?.[0]
                        ? `••••••••••••••••${access.keys[0].last_four}`
                        : "لا يوجد مفتاح بعد"}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10 shrink-0 rounded-xl"
                      onClick={() => setCreateOpen(true)}
                      disabled={!access?.api_enabled}
                    >
                      <RefreshCw className="ml-2 h-4 w-4" /> توليد مفتاح
                    </Button>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">مفتاح التوقيع (HMAC)</Label>
                  <div className="flex items-center gap-2">
                    <code
                      dir="ltr"
                      className="flex h-12 min-w-0 flex-1 items-center rounded-xl border bg-muted/40 px-4 text-left text-sm"
                    >
                      {access?.webhooks?.length ? "••••••••••••••••" : "يُنشأ عند إضافة Webhook"}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10 shrink-0 rounded-xl"
                      onClick={() => {
                        if (access?.webhooks?.[0]) void rotateWebhookSecret(access.webhooks[0].id);
                        else setWebhookCreateOpen(true);
                      }}
                      disabled={busy || !access?.api_enabled}
                    >
                      <RefreshCw className="ml-2 h-4 w-4" />{" "}
                      {access?.webhooks?.length ? "توليد" : "إضافة ربط"}
                    </Button>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    يُستخدم توقيع HMAC للتحقق من إشعارات Webhook عبر الترويسات الأمنية، ولا تظهر قيمة
                    السر إلا مرة واحدة.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-base font-semibold">مثال سريع</h3>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void copy(
                        `curl -H "Authorization: Bearer YOUR_API_KEY" \\\n  "${BASE_URL}/${access?.workspace_id ?? "workspace_id"}/orders"`,
                      )
                    }
                  >
                    <Copy className="ml-2 h-4 w-4" /> نسخ
                  </Button>
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-xl bg-slate-950 p-4 text-left text-xs leading-6 text-slate-100"
                >{`curl -H "Authorization: Bearer YOUR_API_KEY" \\\n  "${BASE_URL}/${access?.workspace_id ?? "workspace_id"}/orders"`}</pre>
              </div>
            </CardContent>
          </Card>

          <Card className="overflow-hidden rounded-2xl border-2 shadow-sm">
            <CardHeader className="pb-3 text-right">
              <CardTitle className="text-lg">أرشيف عمليات الـ API الواردة</CardTitle>
            </CardHeader>
            <CardContent>
              {!access?.logs?.length ? (
                <div className="rounded-xl border border-dashed p-8 text-center text-base text-muted-foreground">
                  لا توجد عمليات بعد
                </div>
              ) : (
                <div className="max-h-[28rem] space-y-2 overflow-y-auto">
                  {access.logs.map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <code dir="ltr" className="rounded bg-muted px-1.5 py-0.5 text-xs">
                            {log.method}
                          </code>
                          <code dir="ltr" className="break-all text-xs">
                            {log.path}
                          </code>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          <time dateTime={log.created_at}>
                            {new Date(log.created_at).toLocaleString("ar-EG")}
                          </time>{" "}
                          · {log.duration_ms} مللي ثانية{log.error_code && ` · ${log.error_code}`}
                        </p>
                      </div>
                      <span
                        className={`w-fit rounded-full px-2 py-1 text-xs ${log.status_code < 400 ? "bg-emerald-500/10 text-emerald-700" : "bg-destructive/10 text-destructive"}`}
                      >
                        {log.status_code}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          <Card className="overflow-hidden rounded-2xl border-2 border-primary/30 shadow-sm">
            <CardHeader className="pb-3 text-right">
              <CardTitle className="text-lg">استقبال الطلبات من Modulator</CardTitle>
              <p className="mt-1 text-sm leading-7 text-muted-foreground">
                يستقبل دفتر الطلبات الجديدة وتحديثات الإلغاء من Modulator عبر Webhook آمن.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {!access?.inbound_integration ? (
                <div className="space-y-3">
                  <Input
                    value={inboundName}
                    onChange={(event) => setInboundName(event.target.value)}
                    placeholder="اسم الربط"
                    maxLength={100}
                  />
                  <Button
                    type="button"
                    onClick={() => void createInbound()}
                    disabled={busy || !access?.api_enabled}
                    className="rounded-xl"
                  >
                    إنشاء رابط الاستقبال
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{access.inbound_integration.name}</span>
                    <Switch
                      checked={access.inbound_integration.is_active}
                      onCheckedChange={(checked) =>
                        void updateInbound("toggle_inbound", { is_active: checked })
                      }
                      disabled={busy}
                      aria-label="تفعيل استقبال Modulator"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs">رابط Webhook الذي تضعه في Modulator</Label>
                    <div className="flex items-center gap-2">
                      <code
                        dir="ltr"
                        className="flex min-w-0 flex-1 items-center rounded-xl border bg-muted/40 px-3 py-3 text-left text-xs break-all"
                      >{`${BASE_URL.replace("/api/public/v1", "")}/api/integrations/modulator/orders/${access.workspace_id}`}</code>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() =>
                          void copy(
                            `${window.location.origin}/api/integrations/modulator/orders/${access.workspace_id}`,
                          )
                        }
                        aria-label="نسخ رابط الاستقبال"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs">سر توقيع Modulator</Label>
                    <div className="flex items-center gap-2">
                      <Input dir="ltr" value={shownInboundSecret ?? "••••••••••••••••"} readOnly />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => shownInboundSecret && void copy(shownInboundSecret)}
                        disabled={!shownInboundSecret}
                      >
                        نسخ السر
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      ضع هذا السر في ربط Modulator الصادر. لا يظهر مجددًا بعد إغلاق الرسالة.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                    <span>الأحداث: order.created و order.updated (إلغاء)</span>
                    <span>· نجاح: {access.inbound_integration.success_count}</span>
                    <span>· فشل: {access.inbound_integration.failure_count}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void updateInbound("rotate_inbound_secret")}
                      disabled={busy}
                    >
                      تدوير السر
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => void deleteInbound()}
                      disabled={busy}
                    >
                      حذف الربط
                    </Button>
                  </div>
                  {access.inbound_events.length > 0 && (
                    <div className="max-h-52 space-y-2 overflow-y-auto border-t pt-3">
                      {access.inbound_events.slice(0, 10).map((event) => (
                        <div
                          key={event.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 p-2 text-xs"
                        >
                          <span dir="ltr">
                            {event.event_type} · {event.source_order_id ?? "—"}
                          </span>
                          <span
                            className={
                              event.status === "processed"
                                ? "text-emerald-700"
                                : event.status === "failed"
                                  ? "text-destructive"
                                  : "text-muted-foreground"
                            }
                          >
                            {event.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
          <Card className="overflow-hidden rounded-2xl border-2 shadow-sm">
            <CardHeader className="pb-3 text-right">
              <CardTitle className="text-lg">ربط نظام خارجي</CardTitle>
              <p className="mt-1 text-sm leading-7 text-muted-foreground">
                شركة شحن، نظام حسابي أو ERP — أرسل له الأحداث المختارة تلقائيًا.
              </p>
            </CardHeader>
            <CardContent>
              <form onSubmit={createWebhook} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="inline-webhook-name" className="text-xs">
                    اسم النظام
                  </Label>
                  <Input
                    id="inline-webhook-name"
                    value={webhookName}
                    onChange={(event) => setWebhookName(event.target.value)}
                    maxLength={100}
                    placeholder="مثال: شركة الشحن"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="inline-webhook-url" className="text-xs">
                    رابط الـ Webhook
                  </Label>
                  <Input
                    id="inline-webhook-url"
                    type="url"
                    dir="ltr"
                    value={webhookUrl}
                    onChange={(event) => setWebhookUrl(event.target.value)}
                    placeholder="https://example.com/webhooks"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="inline-webhook-secret" className="text-xs">
                    التوكن أو المفتاح السري الخاص به
                  </Label>
                  <Input
                    id="inline-webhook-secret"
                    dir="ltr"
                    value={shownWebhookSecret ?? ""}
                    placeholder="يُولّد تلقائيًا بعد الحفظ ويظهر مرة واحدة"
                    readOnly
                  />
                  <p className="text-xs text-muted-foreground">
                    يتم إنشاء سر توقيع آمن من الخادم، ولا نطلب منك تخزينه في المتصفح.
                  </p>
                </div>
                <div className="space-y-3">
                  <Label className="text-xs">الأحداث المرسلة</Label>
                  {WEBHOOK_EVENTS.map((eventName) => (
                    <label
                      key={eventName}
                      className="flex cursor-pointer items-center gap-3 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="h-5 w-5 rounded-full"
                        checked={webhookEvents.includes(eventName)}
                        onChange={(event) =>
                          setWebhookEvents((current) =>
                            event.target.checked
                              ? [...current, eventName]
                              : current.filter((item) => item !== eventName),
                          )
                        }
                      />
                      <code dir="ltr" className="text-xs">
                        {eventName}
                      </code>
                      <span>
                        {eventName === "order.created"
                          ? "فور تأكيد طلب جديد في المحادثة"
                          : "عند تغيير حالة طلب"}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-3 border-t pt-4">
                  <span className="text-sm font-medium">تفعيل الإرسال</span>
                  <Switch
                    checked={webhookEnabled}
                    onCheckedChange={setWebhookEnabled}
                    disabled={busy}
                    aria-label="تفعيل الإرسال"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  {editingWebhookId && (
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-xl"
                      onClick={() => {
                        setEditingWebhookId(null);
                        setWebhookName("");
                        setWebhookUrl("");
                        setWebhookEvents(["order.created"]);
                      }}
                    >
                      إلغاء التعديل
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={busy || !webhookEvents.length}
                    className="rounded-xl"
                  >
                    {editingWebhookId ? "حفظ التغييرات" : "حفظ"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
          <details className="rounded-2xl border bg-card shadow-sm">
            <summary className="cursor-pointer list-none px-5 py-4 text-base font-semibold">
              الأنظمة الخارجية المرتبطة وإدارة التسليمات
            </summary>
            <div className="border-t p-5">
              <CardHeader className="flex flex-col items-start gap-2 pb-3 text-right sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-xl">الأنظمة الخارجية المرتبطة</CardTitle>
                  <p className="mt-1 text-sm leading-7 text-muted-foreground">
                    إدارة الأنظمة الخارجية وسجل عمليات التسليم وإعادة المحاولات.
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setEditingWebhookId(null);
                    setWebhookName("");
                    setWebhookUrl("");
                    setWebhookEvents(["order.created"]);
                    setWebhookCreateOpen(true);
                  }}
                  disabled={!access?.api_enabled || busy}
                  className="rounded-xl"
                >
                  <Plus className="ml-2 h-4 w-4" /> إضافة ربط
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                {!access?.webhooks?.length ? (
                  <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
                    لا توجد عمليات ربط بعد.
                  </div>
                ) : (
                  access.webhooks.map((webhook) => (
                    <div key={webhook.id} className="space-y-4 rounded-xl border p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{webhook.name}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs ${webhook.is_active ? "bg-emerald-500/10 text-emerald-700" : "bg-muted text-muted-foreground"}`}
                            >
                              {webhook.is_active ? "نشط" : "متوقف"}
                            </span>
                          </div>
                          <code
                            dir="ltr"
                            className="block break-all text-left text-xs text-muted-foreground"
                          >
                            {webhook.endpoint_url}
                          </code>
                          <p className="text-xs text-muted-foreground">
                            الأحداث: {webhook.events.join("، ")}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void updateWebhook(webhook.id, {
                                action: "toggle_webhook",
                                is_active: !webhook.is_active,
                              })
                            }
                          >
                            {webhook.is_active ? "إيقاف" : "تفعيل"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => editWebhook(webhook)}
                          >
                            <Pencil className="ml-1 h-4 w-4" /> تعديل
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void rotateWebhookSecret(webhook.id)}
                          >
                            <RefreshCw className="ml-1 h-4 w-4" /> تدوير السر
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => void deleteWebhook(webhook.id)}
                          >
                            <Trash2 className="ml-1 h-4 w-4" /> حذف
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-2 border-t pt-3">
                        <p className="text-xs font-medium text-muted-foreground">آخر التسليمات</p>
                        {access.deliveries
                          .filter((delivery) => delivery.webhook_id === webhook.id)
                          .slice(0, 5).length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            لا توجد محاولات تسليم مسجلة.
                          </p>
                        ) : (
                          access.deliveries
                            .filter((delivery) => delivery.webhook_id === webhook.id)
                            .slice(0, 5)
                            .map((delivery) => (
                              <div
                                key={delivery.id}
                                className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div>
                                  <span className="text-xs">{delivery.event_type}</span>
                                  <span className="mr-2 text-xs text-muted-foreground">
                                    · {delivery.state} · المحاولة {delivery.attempt_count}
                                  </span>
                                  {delivery.last_status_code && (
                                    <span className="mr-2 text-xs text-muted-foreground">
                                      HTTP {delivery.last_status_code}
                                    </span>
                                  )}
                                  {delivery.last_error && (
                                    <p className="mt-1 break-all text-xs text-destructive">
                                      {delivery.last_error}
                                    </p>
                                  )}
                                </div>
                                {delivery.state === "failed" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => void retryDelivery(delivery.id)}
                                  >
                                    إعادة المحاولة
                                  </Button>
                                )}
                              </div>
                            ))
                        )}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </div>
          </details>
        </>
      )}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>إنشاء مفتاح API</DialogTitle>
          </DialogHeader>
          <form onSubmit={createKey} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="key-name">اسم المفتاح</Label>
              <Input
                id="key-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="مثال: نظام المخزون"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="key-environment">البيئة</Label>
              <select
                id="key-environment"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as "test" | "live")}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              >
                <option value="test">اختبار</option>
                <option value="live">مباشر</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="key-expires-at">تاريخ الانتهاء (اختياري)</Label>
              <Input
                id="key-expires-at"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
              />
            </div>
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">الصلاحيات</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {SCOPES.map((scope) => (
                  <label
                    key={scope}
                    className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={scopes.includes(scope)}
                      onChange={(e) =>
                        setScopes((prev) =>
                          e.target.checked ? [...prev, scope] : prev.filter((x) => x !== scope),
                        )
                      }
                    />{" "}
                    <code dir="ltr">{scope}</code>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                إلغاء
              </Button>
              <Button type="submit" disabled={busy}>
                {busy && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}إنشاء المفتاح
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!shownKey}
        onOpenChange={(open) => {
          if (!open) setShownKey(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              انسخ المفتاح الآن
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            لن يظهر هذا المفتاح مرة أخرى. خزّنه في مكان آمن ولا تشاركه.
          </p>
          <code
            dir="ltr"
            className="block break-all rounded-md border bg-muted p-3 text-left text-sm"
          >
            {shownKey}
          </code>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShownKey(null)}>
              تم
            </Button>
            <Button onClick={() => shownKey && void copy(shownKey)}>
              <Copy className="ml-2 h-4 w-4" />
              نسخ المفتاح
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={webhookCreateOpen}
        onOpenChange={(open) => {
          setWebhookCreateOpen(open);
          if (!open) setEditingWebhookId(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingWebhookId ? "تعديل Webhook" : "إضافة Webhook"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={createWebhook} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="webhook-name">الاسم</Label>
              <Input
                id="webhook-name"
                value={webhookName}
                onChange={(event) => setWebhookName(event.target.value)}
                maxLength={100}
                placeholder="مثال: نظام المتجر"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="webhook-url">عنوان HTTPS</Label>
              <Input
                id="webhook-url"
                type="url"
                dir="ltr"
                value={webhookUrl}
                onChange={(event) => setWebhookUrl(event.target.value)}
                placeholder="https://example.com/webhooks"
                required
              />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">الأحداث</legend>
              {WEBHOOK_EVENTS.map((eventName) => (
                <label
                  key={eventName}
                  className="flex items-center gap-2 rounded-md border p-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={webhookEvents.includes(eventName)}
                    onChange={(event) =>
                      setWebhookEvents((current) =>
                        event.target.checked
                          ? [...current, eventName]
                          : current.filter((item) => item !== eventName),
                      )
                    }
                  />
                  <code dir="ltr">{eventName}</code>
                </label>
              ))}
            </fieldset>
            <p className="text-xs text-muted-foreground">
              تُرفض عناوين الشبكات الداخلية.{" "}
              {editingWebhookId
                ? "تغيير العنوان أو الأحداث يحفظ الإعدادات الجديدة فقط."
                : "سيظهر سر التوقيع مرة واحدة بعد الإنشاء، فاحتفظ به بأمان."}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setWebhookCreateOpen(false)}>
                إلغاء
              </Button>
              <Button type="submit" disabled={busy || !webhookEvents.length}>
                {busy && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}
                {editingWebhookId ? "حفظ التغييرات" : "إنشاء"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!shownWebhookSecret}
        onOpenChange={(open) => {
          if (!open) setShownWebhookSecret(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              احفظ سر Webhook الآن
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            يُستخدم هذا السر للتحقق من توقيع HMAC، ولن يظهر مرة أخرى. احفظه في مخزن أسرار آمن.
          </p>
          <code
            dir="ltr"
            className="block break-all rounded-md border bg-muted p-3 text-left text-sm"
          >
            {shownWebhookSecret}
          </code>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShownWebhookSecret(null)}>
              تم
            </Button>
            <Button onClick={() => shownWebhookSecret && void copy(shownWebhookSecret)}>
              <Copy className="ml-2 h-4 w-4" />
              نسخ السر
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
