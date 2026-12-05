import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteOAuthClientProviderFn,
  discoverOAuthClientProviderFn,
  getOAuthClientProvidersAdminFn,
  saveOAuthClientProviderFn,
  setOAuthClientProviderStatusFn,
  startOAuthClientProviderTestFn,
} from "@/lib/oauth/provider-admin.functions";

type Provider = {
  id: string;
  appId: string;
  name: string;
  description: string;
  logoUrl: string | null;
  issuerUrl: string | null;
  discoveryUrl: string | null;
  authorizationUrl: string | null;
  tokenUrl: string | null;
  revocationUrl: string | null;
  clientId: string;
  scopes: string[];
  tokenEndpointAuthMethod: "client_secret_basic" | "client_secret_post" | "none";
  pkceMethod: "S256" | "none";
  status: "draft" | "ready" | "active" | "disabled";
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  hasClientSecret: boolean;
};

type FormState = Omit<
  Provider,
  | "id"
  | "appId"
  | "status"
  | "lastTestedAt"
  | "lastTestOk"
  | "lastTestError"
  | "hasClientSecret"
  | "logoUrl"
> & {
  id?: string;
  logoUrl: string;
  issuerUrl: string;
  discoveryUrl: string;
  authorizationUrl: string;
  tokenUrl: string;
  revocationUrl: string;
  clientSecret: string;
  scopesText: string;
};

const queryKey = ["oauth-client-providers-admin"] as const;
const emptyForm: FormState = {
  name: "",
  description: "",
  logoUrl: "",
  issuerUrl: "",
  discoveryUrl: "",
  authorizationUrl: "",
  tokenUrl: "",
  revocationUrl: "",
  clientId: "",
  clientSecret: "",
  scopes: [],
  scopesText: "openid profile email",
  tokenEndpointAuthMethod: "client_secret_basic",
  pkceMethod: "S256",
};

const statusText: Record<Provider["status"], string> = {
  draft: "مسودة — أكمل الإعدادات واختبر الاتصال",
  ready: "جاهز — اجتاز الاختبار ويمكن تفعيله",
  active: "فعال",
  disabled: "معطل",
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "حدث خطأ غير متوقع. حاول مجددًا.";
}

export default function OAuthClientProvidersAdminPanel() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey, queryFn: () => getOAuthClientProvidersAdminFn() });
  const saveProvider = useServerFn(saveOAuthClientProviderFn);
  const discoverProvider = useServerFn(discoverOAuthClientProviderFn);
  const testProvider = useServerFn(startOAuthClientProviderTestFn);
  const setStatus = useServerFn(setOAuthClientProviderStatusFn);
  const deleteProvider = useServerFn(deleteOAuthClientProviderFn);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const data = query.data;

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey });
  }

  async function copy(value: string, label: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`تم نسخ ${label}.`);
    } catch {
      toast.error("تعذر النسخ تلقائيًا؛ حدّد النص وانسخه يدويًا.");
    }
  }

  function edit(provider: Provider) {
    setForm({
      id: provider.id,
      name: provider.name,
      description: provider.description ?? "",
      logoUrl: provider.logoUrl ?? "",
      issuerUrl: provider.issuerUrl ?? "",
      discoveryUrl: provider.discoveryUrl ?? "",
      authorizationUrl: provider.authorizationUrl ?? "",
      tokenUrl: provider.tokenUrl ?? "",
      revocationUrl: provider.revocationUrl ?? "",
      clientId: provider.clientId,
      clientSecret: "",
      scopes: [...provider.scopes],
      scopesText: provider.scopes.join(" "),
      tokenEndpointAuthMethod: provider.tokenEndpointAuthMethod,
      pkceMethod: provider.pkceMethod,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await saveProvider({
        data: {
          ...(form.id ? { id: form.id } : {}),
          name: form.name.trim(),
          description: form.description.trim(),
          logoUrl: form.logoUrl.trim(),
          issuerUrl: form.issuerUrl.trim(),
          discoveryUrl: form.discoveryUrl.trim(),
          authorizationUrl: form.authorizationUrl.trim(),
          tokenUrl: form.tokenUrl.trim(),
          revocationUrl: form.revocationUrl.trim(),
          clientId: form.clientId.trim(),
          ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
          scopes: form.scopesText
            .split(/[\s,]+/)
            .map((scope) => scope.trim())
            .filter(Boolean),
          tokenEndpointAuthMethod: form.tokenEndpointAuthMethod,
          pkceMethod: form.pkceMethod,
        },
      });
      // The server result is used only for identity; never retain or render secret material.
      const savedId = (result.provider as Provider).id;
      setForm(emptyForm);
      toast.success(form.id ? "تم حفظ تعديلات المزود." : "تم حفظ مزود OAuth.");
      await refresh();
      if (!savedId) toast.message("تم الحفظ؛ حدّث القائمة للتحقق من السجل.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function discover(id: string) {
    setWorkingId(id);
    try {
      await discoverProvider({ data: { id } });
      toast.success("تم اكتشاف بيانات المزود وتحديث الإعدادات.");
      await refresh();
    } catch (error) {
      toast.error(`تعذر اكتشاف البيانات: ${errorMessage(error)}`);
    } finally {
      setWorkingId(null);
    }
  }

  async function startTest(provider: Provider) {
    setWorkingId(provider.id);
    try {
      const result = await testProvider({ data: { id: provider.id } });
      toast.message("سيتم نقلك إلى صفحة التفويض لإجراء اختبار OAuth فعلي.");
      window.location.assign(result.authorizeUrl);
    } catch (error) {
      toast.error(`تعذر بدء الاختبار: ${errorMessage(error)}`);
      setWorkingId(null);
    }
  }

  async function changeStatus(provider: Provider, status: "active" | "disabled") {
    if (status === "active" && provider.status !== "ready") {
      toast.error("لا يمكن التفعيل إلا بعد اكتمال الإعداد واجتياز الاختبار (حالة جاهز).");
      return;
    }
    const warning =
      status === "active"
        ? `تفعيل «${provider.name}» والسماح باستخدامه؟`
        : `تعطيل «${provider.name}»؟ قد تتوقف عمليات تسجيل الدخول المرتبطة به.`;
    if (!window.confirm(warning)) return;
    setWorkingId(provider.id);
    try {
      await setStatus({ data: { id: provider.id, status } });
      toast.success(status === "active" ? "تم تفعيل المزود." : "تم تعطيل المزود.");
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setWorkingId(null);
    }
  }

  async function remove(provider: Provider) {
    if (!window.confirm(`حذف «${provider.name}» نهائيًا؟ لن يمكن التراجع عن هذا الإجراء.`)) return;
    setWorkingId(provider.id);
    try {
      await deleteProvider({ data: { id: provider.id } });
      toast.success("تم حذف المزود.");
      if (form.id === provider.id) setForm(emptyForm);
      await refresh();
    } catch (error) {
      toast.error(`تعذر الحذف: ${errorMessage(error)}`);
    } finally {
      setWorkingId(null);
    }
  }

  if (query.isLoading) {
    return (
      <div dir="rtl" className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <LoaderCircle className="h-4 w-4 animate-spin" /> جارٍ تحميل مزودي OAuth…
      </div>
    );
  }

  if (query.isError || !data) {
    return (
      <div dir="rtl" className="space-y-3 rounded-xl border border-destructive/30 p-4 text-sm">
        <p className="text-destructive">
          تعذر تحميل إعدادات مزودي OAuth: {errorMessage(query.error)}
        </p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          <RefreshCw className="ml-2 h-4 w-4" />
          إعادة المحاولة
        </Button>
      </div>
    );
  }

  return (
    <div dir="rtl" className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-1">
        <h2 className="text-xl font-bold">الاتصال بمزوّد OAuth خارجي</h2>
        <p className="text-sm text-muted-foreground">
          سجّل عنوان Callback لدى الطرف الآخر، ثم احفظ بياناته واختبرها من بطاقة المزود. بعد نجاح
          الاختبار فعّل المزود، ثم افتح «التكاملات» واضغط «ربط» لإتمام الاتصال الدائم.
        </p>
      </header>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div>
            <h3 className="font-semibold">معلومات ترسلها إلى الطرف الآخر</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              سجّل عنوان Callback أدناه في إعدادات تطبيقك لدى مزوّد الهوية، كـ Redirect URI، حرفيًا.
            </p>
          </div>
          <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <p>
              <b>هذا هو عنوان العودة إلى دفتر.</b> يجب أن يضيفه مسؤول التطبيق الخارجي إلى قائمة
              عناوين Redirect URI المسموح بها قبل اختبار الربط.
            </p>
          </div>
          <CopyRow
            label="عنوان Callback — سجّله لدى الطرف الثالث"
            value={data.callbackUrl ?? ""}
            onCopy={() => void copy(data.callbackUrl ?? "", "عنوان Callback")}
          />
          <CopyRow
            label="Issuer URL"
            value={data.issuerUrl ?? ""}
            onCopy={() => void copy(data.issuerUrl ?? "", "Issuer URL")}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 md:p-6">
          <form onSubmit={submit} className="space-y-4">
            <div>
              <h3 className="font-semibold">بيانات تلصقها من الطرف الآخر</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                خذ Client ID وClient Secret وروابط OAuth وScopes من لوحة تحكم التطبيق الخارجي. يمكن
                ترك Client Secret فارغًا عند التعديل للاحتفاظ بالسر الحالي؛ لا يُعاد عرض السر المحفوظ.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="اسم المزود" id="provider-name">
                <Input
                  id="provider-name"
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label="Client ID" id="provider-client-id">
                <Input
                  id="provider-client-id"
                  required
                  dir="ltr"
                  value={form.clientId}
                  onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                />
              </Field>
              <Field label="وصف" id="provider-description">
                <Input
                  id="provider-description"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </Field>
              <Field label="رابط الشعار (اختياري)" id="provider-logo">
                <Input
                  id="provider-logo"
                  type="url"
                  dir="ltr"
                  value={form.logoUrl ?? ""}
                  onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                />
              </Field>
              <Field label="Issuer URL" id="provider-issuer">
                <Input
                  id="provider-issuer"
                  type="url"
                  required
                  dir="ltr"
                  value={form.issuerUrl}
                  onChange={(e) => setForm({ ...form, issuerUrl: e.target.value })}
                />
              </Field>
              <Field label="Discovery URL" id="provider-discovery">
                <Input
                  id="provider-discovery"
                  type="url"
                  dir="ltr"
                  value={form.discoveryUrl}
                  onChange={(e) => setForm({ ...form, discoveryUrl: e.target.value })}
                  placeholder="https://…/.well-known/openid-configuration"
                />
              </Field>
              <Field label="Authorization URL" id="provider-auth-url">
                <Input
                  id="provider-auth-url"
                  type="url"
                  dir="ltr"
                  value={form.authorizationUrl}
                  onChange={(e) => setForm({ ...form, authorizationUrl: e.target.value })}
                />
              </Field>
              <Field label="Token URL" id="provider-token-url">
                <Input
                  id="provider-token-url"
                  type="url"
                  dir="ltr"
                  value={form.tokenUrl}
                  onChange={(e) => setForm({ ...form, tokenUrl: e.target.value })}
                />
              </Field>
              <Field label="Revocation URL (اختياري)" id="provider-revoke-url">
                <Input
                  id="provider-revoke-url"
                  type="url"
                  dir="ltr"
                  value={form.revocationUrl}
                  onChange={(e) => setForm({ ...form, revocationUrl: e.target.value })}
                />
              </Field>
              <Field label="Client Secret" id="provider-secret">
                <Input
                  id="provider-secret"
                  type="password"
                  autoComplete="new-password"
                  dir="ltr"
                  value={form.clientSecret}
                  onChange={(e) => setForm({ ...form, clientSecret: e.target.value })}
                  placeholder={form.id ? "اتركه فارغًا للاحتفاظ بالسر" : "أدخل سر العميل"}
                  required={!form.id && form.tokenEndpointAuthMethod !== "none"}
                  disabled={form.tokenEndpointAuthMethod === "none"}
                />
              </Field>
            </div>
            <Field label="Scopes — افصل بينها بمسافة أو فاصلة" id="provider-scopes">
              <Textarea
                id="provider-scopes"
                rows={2}
                dir="ltr"
                className="text-left"
                value={form.scopesText}
                onChange={(e) => setForm({ ...form, scopesText: e.target.value })}
                placeholder="openid profile email"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="مصادقة Token Endpoint" id="provider-auth-method">
                <select
                  id="provider-auth-method"
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={form.tokenEndpointAuthMethod}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tokenEndpointAuthMethod: e.target
                        .value as FormState["tokenEndpointAuthMethod"],
                    })
                  }
                >
                  <option value="client_secret_basic">client_secret_basic</option>
                  <option value="client_secret_post">client_secret_post</option>
                  <option value="none">none (دون سر)</option>
                </select>
              </Field>
              <Field label="PKCE" id="provider-pkce">
                <select
                  id="provider-pkce"
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={form.pkceMethod}
                  onChange={(e) =>
                    setForm({ ...form, pkceMethod: e.target.value as FormState["pkceMethod"] })
                  }
                >
                  <option value="S256">S256</option>
                  <option value="none">بدون PKCE</option>
                </select>
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />
                ) : (
                  <Check className="ml-2 h-4 w-4" />
                )}
                {form.id ? "حفظ التعديلات" : "حفظ المزود"}
              </Button>
              {form.id && (
                <Button type="button" variant="outline" onClick={() => setForm(emptyForm)}>
                  إلغاء التعديل
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">المزودون المسجلون ({data.providers.length})</h3>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="ml-2 h-4 w-4" />
            تحديث
          </Button>
        </div>
        {data.providers.length === 0 ? (
          <Card>
            <CardContent className="p-5 text-sm text-muted-foreground">
              لا يوجد مزودون بعد. أضف مزودًا من النموذج أعلاه.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {data.providers.map((provider: Provider) => {
              const isWorking = workingId === provider.id;
              return (
                <Card key={provider.id}>
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold">{provider.name}</h4>
                          <span
                            className={`rounded-full px-2 py-1 text-xs ${provider.status === "active" ? "bg-primary/10 text-primary" : provider.status === "ready" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}
                          >
                            {statusText[provider.status]}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {provider.description || "دون وصف"}
                        </p>
                      </div>
                      {provider.logoUrl && (
                        <img
                          src={provider.logoUrl}
                          alt=""
                          className="h-10 w-10 rounded-md object-contain"
                        />
                      )}
                    </div>
                    <CopyRow
                      label="Client ID"
                      value={provider.clientId}
                      onCopy={() => void copy(provider.clientId, "Client ID")}
                    />
                    <p className="text-xs text-muted-foreground">
                      {provider.scopes.join(" · ") || "لا توجد Scopes"} · PKCE:{" "}
                      {provider.pkceMethod} · السر:{" "}
                      {provider.hasClientSecret
                        ? "محفوظ (غير معروض)"
                        : provider.tokenEndpointAuthMethod === "none"
                          ? "غير مطلوب"
                          : "غير مضبوط"}
                    </p>
                    {provider.lastTestedAt && (
                      <p className="text-xs">
                        آخر اختبار: {new Date(provider.lastTestedAt).toLocaleString("ar")} —{" "}
                        {provider.lastTestOk ? (
                          <span className="text-emerald-700 dark:text-emerald-300">نجح</span>
                        ) : (
                          <span className="text-destructive">لم ينجح</span>
                        )}
                      </p>
                    )}
                    {provider.lastTestError && (
                      <p
                        role="status"
                        className="break-words rounded-md bg-destructive/5 p-2 text-xs text-destructive"
                      >
                        نتيجة الاختبار: {provider.lastTestError}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 border-t pt-3">
                      <Button variant="outline" size="sm" onClick={() => edit(provider)}>
                        تعديل
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void discover(provider.id)}
                        disabled={isWorking}
                      >
                        <RefreshCw className={`ml-2 h-4 w-4 ${isWorking ? "animate-spin" : ""}`} />
                        اكتشاف metadata
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void startTest(provider)}
                        disabled={
                          isWorking ||
                          provider.status === "disabled" ||
                          !provider.authorizationUrl ||
                          !provider.tokenUrl ||
                          !provider.clientId ||
                          !provider.scopes.length ||
                          (provider.tokenEndpointAuthMethod !== "none" && !provider.hasClientSecret)
                        }
                      >
                        <ExternalLink className="ml-2 h-4 w-4" />
                        اختبار OAuth
                      </Button>
                      {provider.status !== "active" ? (
                        <Button
                          size="sm"
                          onClick={() => void changeStatus(provider, "active")}
                          disabled={isWorking || provider.status !== "ready"}
                        >
                          <ShieldCheck className="ml-2 h-4 w-4" />
                          تفعيل
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void changeStatus(provider, "disabled")}
                          disabled={isWorking}
                        >
                          <ShieldOff className="ml-2 h-4 w-4" />
                          تعطيل
                        </Button>
                      )}
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => void remove(provider)}
                        disabled={isWorking}
                      >
                        <Trash2 className="ml-2 h-4 w-4" />
                        حذف
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function CopyRow({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p dir="ltr" className="break-all rounded bg-muted/60 px-2 py-1 text-left text-xs">
          {value || "غير متاح"}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`نسخ ${label}`}
        disabled={!value}
        onClick={onCopy}
      >
        <Copy className="h-4 w-4" />
      </Button>
    </div>
  );
}
