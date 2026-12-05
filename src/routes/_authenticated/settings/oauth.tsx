import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  Clipboard,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { OAUTH_SCOPES } from "@/lib/oauth/apps";
import type { ManagedOAuthClient } from "@/lib/oauth/admin.server";
import OAuthClientProvidersAdminPanel from "./oauth-client-providers.admin";
import {
  createOAuthAdminClientFn,
  getOAuthAdminOverviewFn,
  importLegacyOAuthAdminClientFn,
  initializeOAuthEncryptionKeyVaultFn,
  revealOAuthAdminClientSecretFn,
  rotateOAuthAdminClientSecretFn,
  updateOAuthAdminClientFn,
} from "@/lib/oauth/admin.functions";

const overviewQueryOptions = queryOptions({
  queryKey: ["oauth-admin-overview"],
  queryFn: () => getOAuthAdminOverviewFn(),
});

export const Route = createFileRoute("/_authenticated/settings/oauth")({
  head: () => ({
    meta: [
      { title: "إدارة OAuth | دفتر" },
      {
        name: "description",
        content: "إدارة اتصالات OAuth الصادرة والواردة مع التطبيقات الخارجية.",
      },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(overviewQueryOptions),
  component: OAuthAdminPage,
});

type FormState = {
  name: string;
  description: string;
  redirectUris: string;
  scopes: string[];
  isPublic: boolean;
  isActive: boolean;
};

const emptyForm: FormState = {
  name: "",
  description: "",
  redirectUris: "",
  scopes: ["integration.connect"],
  isPublic: false,
  isActive: true,
};

function OAuthAdminPage() {
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(overviewQueryOptions);
  const createClient = useServerFn(createOAuthAdminClientFn);
  const updateClient = useServerFn(updateOAuthAdminClientFn);
  const importLegacyClient = useServerFn(importLegacyOAuthAdminClientFn);
  const initializeEncryptionKey = useServerFn(initializeOAuthEncryptionKeyVaultFn);
  const revealSecret = useServerFn(revealOAuthAdminClientSecretFn);
  const rotateSecret = useServerFn(rotateOAuthAdminClientSecretFn);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editing, setEditing] = useState<ManagedOAuthClient | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [secretText, setSecretText] = useState<{
    clientId: string;
    secret: string;
    label: string;
  } | null>(null);
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, string | null>>({});

  const selectedClient =
    data.clients.find((client) => client.id === selectedId) ?? data.clients[0] ?? null;
  const displayedSecret = selectedClient ? (visibleSecrets[selectedClient.id] ?? null) : null;

  const transferBundle = useMemo(() => {
    if (!data.issuer || !selectedClient) return null;
    return {
      application: "دفتر",
      base_url: data.issuer,
      oauth_issuer: data.issuer,
      authorization_url: `${data.issuer}/oauth/authorize`,
      token_url: `${data.issuer}/api/public/oauth/token`,
      revocation_url: `${data.issuer}/api/public/oauth/revoke`,
      discovery_url: `${data.issuer}/api/public/oauth/metadata`,
      client_id: selectedClient.clientId,
      ...(displayedSecret ? { client_secret: displayedSecret } : {}),
      redirect_uris: selectedClient.redirectUris,
      scopes: selectedClient.allowedScopes,
      pkce: { required: true, method: "S256" },
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_methods: selectedClient.isPublic
        ? ["none"]
        : ["client_secret_basic", "client_secret_post"],
      https_required: data.issuer.startsWith("https://"),
    };
  }, [data.issuer, selectedClient, displayedSecret]);

  async function copyValue(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`تم نسخ ${label}.`);
    } catch {
      toast.error("تعذر النسخ تلقائيًا. حدّد النص وانسخه يدويًا.");
    }
  }

  async function initializeVaultKey() {
    setBusy(true);
    try {
      const result = await initializeEncryptionKey();
      if (result.ready) {
        toast.success(
          result.created
            ? "تمت تهيئة مفتاح OAuth الثابت في Supabase Vault."
            : "مفتاح OAuth جاهز بالفعل.",
        );
      } else {
        toast.error("تعذر تأكيد جاهزية مفتاح OAuth. لم يتم عرض أي قيمة مفتاح.");
      }
      await refreshOverview();
    } catch (error) {
      toast.error(messageForError(error));
    } finally {
      setBusy(false);
    }
  }

  async function refreshOverview() {
    await queryClient.invalidateQueries({ queryKey: ["oauth-admin-overview"] });
  }

  function resetForm() {
    setForm(emptyForm);
    setEditing(null);
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const payload = {
      name: form.name,
      description: form.description,
      redirectUris: form.redirectUris
        .split(/\r?\n/)
        .map((value) => value.trim())
        .filter(Boolean),
      allowedScopes: form.scopes as (typeof OAUTH_SCOPES)[number][],
      ...(editing
        ? { id: editing.id, isActive: form.isActive }
        : { isPublic: form.isPublic, isActive: form.isActive }),
    };
    try {
      if (editing) {
        const result = await updateClient({ data: payload });
        setSelectedId(result.id);
        toast.success("تم تحديث تسجيل التطبيق.");
      } else {
        const result = await createClient({ data: payload });
        setSelectedId(result.client.id);
        setSecretText(
          result.clientSecret
            ? {
                clientId: result.client.clientId,
                secret: result.clientSecret,
                label: "سر العميل الجديد",
              }
            : null,
        );
        toast.success("تم إنشاء تسجيل OAuth.");
      }
      resetForm();
      await refreshOverview();
    } catch (error) {
      toast.error(messageForError(error));
    } finally {
      setBusy(false);
    }
  }

  function beginEdit(client: ManagedOAuthClient) {
    setEditing(client);
    setForm({
      name: client.name,
      description: client.description,
      redirectUris: client.redirectUris.join("\n"),
      scopes: [...client.allowedScopes],
      isPublic: client.isPublic,
      isActive: client.isActive,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function importLegacy(appId: "modrator" | "kassebni") {
    setBusy(true);
    try {
      const result = await importLegacyClient({ data: { appId } });
      setSelectedId(result.id);
      toast.success(
        "تم نقل تسجيل التطبيق من إعدادات البيئة إلى إدارة قاعدة البيانات مع الحفاظ على بياناته.",
      );
      await refreshOverview();
    } catch (error) {
      toast.error(messageForError(error));
    } finally {
      setBusy(false);
    }
  }

  async function toggleReveal(client: ManagedOAuthClient) {
    if (visibleSecrets[client.id]) {
      setVisibleSecrets((current) => ({ ...current, [client.id]: null }));
      return;
    }
    setBusy(true);
    try {
      const result = await revealSecret({ data: { id: client.id } });
      setVisibleSecrets((current) => ({ ...current, [client.id]: result.clientSecret }));
      if (result.clientSecret)
        toast.success("تم كشف السر لهذا العرض فقط. لا تشاركه إلا مع مسؤول التطبيق الطرفي.");
      else toast.message("هذا تطبيق عام ولا يستخدم Client Secret.");
    } catch (error) {
      toast.error(messageForError(error));
    } finally {
      setBusy(false);
    }
  }

  async function rotate(client: ManagedOAuthClient) {
    const confirmed = window.confirm(
      `تدوير Client Secret لـ «${client.name}»؟ يجب تحديث إعدادات التطبيق الطرفي فورًا؛ لن يستطيع استخدام السر القديم لتجديد الرموز أو استبدال رموز التفويض. قد تبقى رموز الوصول الصادرة سابقًا صالحة حتى انتهاء مدتها.`,
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await rotateSecret({ data: { id: client.id } });
      setVisibleSecrets((current) => ({ ...current, [client.id]: result.clientSecret }));
      setSecretText({
        clientId: client.clientId,
        secret: result.clientSecret,
        label: "Client Secret الجديد",
      });
      toast.success("دُوّر السر. انسخه وسلّمه لمسؤول التطبيق الطرفي الآن.");
      await refreshOverview();
    } catch (error) {
      toast.error(messageForError(error));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(client: ManagedOAuthClient) {
    const next = !client.isActive;
    const warning = next
      ? `تفعيل «${client.name}» والسماح به ببدء اتصالات OAuth؟`
      : `تعطيل «${client.name}»؟ سيُبطل ذلك رموز التفويض والرموز الصادرة واتصالاته الحالية.`;
    if (!window.confirm(warning)) return;
    setBusy(true);
    try {
      await updateClient({
        data: {
          id: client.id,
          name: client.name,
          description: client.description,
          redirectUris: client.redirectUris,
          allowedScopes: client.allowedScopes,
          isActive: next,
        },
      });
      toast.success(next ? "تم تفعيل التطبيق." : "تم تعطيل التطبيق وإبطال اتصالاته الواردة.");
      await refreshOverview();
    } catch (error) {
      toast.error(messageForError(error));
    } finally {
      setBusy(false);
    }
  }

  function toggleScope(scope: string, checked: boolean) {
    setForm((current) => ({
      ...current,
      scopes: checked
        ? [...current.scopes, scope]
        : current.scopes.filter((item) => item !== scope),
    }));
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6" dir="rtl">
      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">إدارة OAuth</h1>
            <p className="text-sm text-muted-foreground">
              افصل إعداد اتصال دفتر بالتطبيقات الخارجية عن إعداد استقبال اتصالاتها بدفتر.
            </p>
          </div>
        </div>
      </header>

      {!data.issuer && (
        <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <b>لم يُحدَّد OAuth Issuer آمن لهذا النشر.</b>
            <p className="mt-1">
              في بيئة الإنتاج لا نولّد الروابط من Host الطلب. اضبط OAUTH_ISSUER_URL إلى عنوان النطاق
              الرسمي، أو استخدم قيمة منصة استضافة موثوقة يدعمها التطبيق. ستظل صفحة الإدارة بلا روابط
              جاهزة حتى ذلك الحين.
            </p>
          </div>
        </div>
      )}
      {!data.encryptionConfigured && (
        <div className="flex gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div>
            <b>مفتاح التشفير غير مضبوط.</b>
            <p className="mt-1">
              لا يمكن إصدار أو كشف أسرار العملاء أو استخدام رموز OAuth المشفرة حتى يتوفر مفتاح ثابت.
              لا تغيّر مفتاح البيئة الموجود؛ عند غيابه يمكن تهيئة مفتاح ثابت في Supabase Vault.
            </p>
            {data.vaultInitializationNeeded && (
              <Button className="mt-3" onClick={initializeVaultKey} disabled={busy}>
                {busy && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}
                تهيئة مفتاح ثابت في Supabase Vault
              </Button>
            )}
            {data.encryptionKeySource === "invalid-environment" && (
              <p className="mt-2 text-destructive">
                متغير البيئة موجود لكنه غير صالح؛ صحّحه في إعدادات الخادم. لم يتم استخدام Vault كبديل
                تلقائي.
              </p>
            )}
          </div>
        </div>
      )}
      {data.encryptionConfigured && (
        <p className="text-xs text-muted-foreground">
          مفتاح التشفير جاهز — المصدر:{" "}
          {data.encryptionKeySource === "environment" ? "بيئة الخادم" : "Supabase Vault"}. لا تُعرض
          قيمة المفتاح في الواجهة.
        </p>
      )}

      <Accordion type="multiple" defaultValue={[]} className="grid w-full grid-cols-1 gap-4">
        <AccordionItem value="connection" className="w-full overflow-hidden rounded-xl border bg-card px-5">
          <AccordionTrigger className="gap-4 py-5 text-right hover:no-underline">
            <div className="space-y-1 text-right">
              <h2 className="text-lg font-bold">الاتصال</h2>
              <p className="text-sm font-normal text-muted-foreground">
                إعداد اتصال دفتر بمزوّد OAuth خارجي وإدخال بياناته.
              </p>
            </div>
          </AccordionTrigger>
          <AccordionContent>
            <section className="space-y-3 border-t pt-5">
              <OAuthClientProvidersAdminPanel />
            </section>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="receive" className="w-full overflow-hidden rounded-xl border bg-card px-5">
          <AccordionTrigger className="gap-4 py-5 text-right hover:no-underline">
            <div className="space-y-1 text-right">
              <h2 className="text-lg font-bold">الاستقبال</h2>
              <p className="text-sm font-normal text-muted-foreground">
                عرض بيانات OAuth التي تقدّمها دفتر وإدارة التطبيقات التي تتصل بها.
              </p>
            </div>
          </AccordionTrigger>
          <AccordionContent>
      <section className="space-y-3">
        <SectionTitle
          title="إعدادات خادم دفتر"
          subtitle="مصدرها Metadata نفسه؛ لا تُنشأ من Host يرسله العميل."
        />
        <Card>
          <CardContent className="grid gap-4 p-4 sm:grid-cols-2">
            <CopyField
              label="Base URL / OAuth Issuer"
              value={data.issuer ?? "غير متاح في بيئة التشغيل الحالية"}
              onCopy={() => data.issuer && copyValue(data.issuer, "Issuer")}
            />
            <CopyField
              label="Authorization URL"
              value={data.metadata?.authorization_endpoint ?? "—"}
              onCopy={() =>
                data.metadata?.authorization_endpoint &&
                copyValue(data.metadata.authorization_endpoint, "Authorization URL")
              }
            />
            <CopyField
              label="Token URL"
              value={data.metadata?.token_endpoint ?? "—"}
              onCopy={() =>
                data.metadata?.token_endpoint &&
                copyValue(data.metadata.token_endpoint, "Token URL")
              }
            />
            <CopyField
              label="Revocation URL"
              value={data.metadata?.revocation_endpoint ?? "—"}
              onCopy={() =>
                data.metadata?.revocation_endpoint &&
                copyValue(data.metadata.revocation_endpoint, "Revoke URL")
              }
            />
            <CopyField
              label="Discovery / Metadata URL"
              value={data.metadataUrl ?? "—"}
              onCopy={() => data.metadataUrl && copyValue(data.metadataUrl, "Discovery URL")}
            />
            <CopyField
              label="مسار الموافقة"
              value={
                data.issuer
                  ? `${data.issuer}/oauth/authorize`
                  : "/oauth/authorize (المضيف غير مكتشف)"
              }
              onCopy={() =>
                data.issuer && copyValue(`${data.issuer}/oauth/authorize`, "مسار الموافقة")
              }
            />
            <div className="sm:col-span-2 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
              <span>OAuth 2.0 Authorization Code + Refresh Token</span>
              <span>PKCE إلزامي: S256 فقط</span>
              <span>HTTPS: {data.issuer?.startsWith("https://") ? "مطلوب" : "غير مؤكد"}</span>
              <span>المصادقة: client_secret_basic / client_secret_post / none للعملاء العامة</span>
            </div>
            <div className="sm:col-span-2 flex flex-wrap gap-2">
              {data.scopes.map((item) => (
                <span key={item.scope} className="rounded-full bg-muted px-3 py-1 text-xs">
                  <b dir="ltr">{item.scope}</b> — {item.description}
                </span>
              ))}
            </div>
            {data.metadata && (
              <div className="sm:col-span-2 flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    copyValue(JSON.stringify(data.metadata, null, 2), "Metadata كاملة")
                  }
                >
                  <Copy className="ml-2 h-4 w-4" />
                  نسخ Metadata
                </Button>
                <a
                  href={data.metadataUrl ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-accent"
                >
                  <Link2 className="ml-2 h-4 w-4" />
                  فتح Discovery
                </a>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3">
        <SectionTitle
          title={editing ? `تعديل تسجيل: ${editing.name}` : "تسجيل تطبيق طرفي"}
          subtitle="كل تطبيق يحصل على Client ID وسر مستقلين وروابط عودة وصلاحيات محددة."
        />
        <Card>
          <CardContent className="p-4 md:p-6">
            <form onSubmit={submitForm} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="oauth-client-name">اسم التطبيق</Label>
                  <Input
                    id="oauth-client-name"
                    value={form.name}
                    maxLength={100}
                    required
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="مثال: مودريتور"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="oauth-client-description">وصف مختصر</Label>
                  <Input
                    id="oauth-client-description"
                    value={form.description}
                    maxLength={300}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="الغرض من التكامل"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="oauth-client-redirects">
                  Redirect URI(s) معتمدة — رابط واحد بكل سطر
                </Label>
                <Textarea
                  id="oauth-client-redirects"
                  value={form.redirectUris}
                  required
                  rows={3}
                  dir="ltr"
                  className="text-left"
                  onChange={(e) => setForm({ ...form, redirectUris: e.target.value })}
                  placeholder="https://partner.example.com/oauth/callback"
                />
                <p className="text-xs text-muted-foreground">
                  تطابق حرفي؛ في الإنتاج تُقبل روابط HTTPS فقط. لا تستخدم wildcard.
                </p>
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">الصلاحيات التي يسمح للتطبيق بطلبها</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {data.scopes.map((item) => (
                    <label
                      key={item.scope}
                      className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm"
                    >
                      <Checkbox
                        checked={form.scopes.includes(item.scope)}
                        onCheckedChange={(checked) => toggleScope(item.scope, checked === true)}
                      />
                      <span>
                        <b dir="ltr" className="block">
                          {item.scope}
                        </b>
                        <span className="text-muted-foreground">{item.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-5 text-sm">
                {!editing && (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={form.isPublic}
                      onCheckedChange={(checked) =>
                        setForm({ ...form, isPublic: checked === true })
                      }
                    />
                    تطبيق عام بلا Client Secret (PKCE يظل إلزاميًا)
                  </label>
                )}
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={form.isActive}
                    onCheckedChange={(checked) => setForm({ ...form, isActive: checked === true })}
                  />
                  التسجيل فعال
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  disabled={busy || (!data.encryptionConfigured && !form.isPublic)}
                >
                  {busy && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}
                  {editing ? (
                    "حفظ التعديلات"
                  ) : (
                    <>
                      <Plus className="ml-2 h-4 w-4" />
                      إنشاء تسجيل OAuth
                    </>
                  )}
                </Button>
                {editing && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    إلغاء التعديل
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      </section>

      {secretText && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="flex items-start gap-3">
            <KeyRound className="mt-0.5 h-5 w-5 text-primary" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-semibold">{secretText.label} — انسخه الآن وسلّمه عبر قناة آمنة</p>
              <p className="text-sm text-muted-foreground">
                لن تتم إعادة عرضه تلقائيًا بعد مغادرة هذه الصفحة. لا ترسله في سجل محادثات عام.
              </p>
              <CopyField
                label="Client ID"
                value={secretText.clientId}
                onCopy={() => copyValue(secretText.clientId, "Client ID")}
              />
              <CopyField
                label="Client Secret"
                value={secretText.secret}
                secret
                onCopy={() => copyValue(secretText.secret, "Client Secret")}
              />
            </div>
            <Button variant="ghost" size="sm" onClick={() => setSecretText(null)}>
              إخفاء
            </Button>
          </div>
        </div>
      )}

      <section className="space-y-3">
        <SectionTitle
          title="التسجيلات المُدارة"
          subtitle={`${data.clients.length} تسجيل — الأسرار لا تُرسل في قائمة التسجيلات.`}
        />
        {data.clients.length === 0 ? (
          <Card>
            <CardContent className="p-5 text-sm text-muted-foreground">
              لا توجد تسجيلات مُدارة بعد. أنشئ تسجيلًا أعلاه أو انقل بيانات تطبيق قائم من متغيرات
              البيئة.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.clients.map((client) => (
              <Card key={client.id} className={client.isActive ? "" : "opacity-75"}>
                <CardContent className="space-y-4 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-bold">{client.name}</h3>
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs ${client.isActive ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}
                        >
                          {client.isActive ? "فعال" : "معطل"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        أنشئ في {formatDate(client.createdAt)}
                        {client.lastSecretRotatedAt
                          ? ` · آخر تدوير ${formatDate(client.lastSecretRotatedAt)}`
                          : ""}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {client.description || "دون وصف"}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button variant="outline" size="sm" onClick={() => beginEdit(client)}>
                        تعديل
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={client.isActive ? "تعطيل" : "تفعيل"}
                        title={client.isActive ? "تعطيل وإبطال الاتصالات" : "تفعيل"}
                        onClick={() => toggleActive(client)}
                        disabled={busy}
                      >
                        {client.isActive ? (
                          <ShieldOff className="h-4 w-4 text-destructive" />
                        ) : (
                          <ShieldCheck className="h-4 w-4 text-primary" />
                        )}
                      </Button>
                    </div>
                  </div>
                  <CopyField
                    label="Client ID"
                    value={client.clientId}
                    onCopy={() => copyValue(client.clientId, "Client ID")}
                  />
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Redirect URIs</p>
                    {client.redirectUris.map((uri) => (
                      <p
                        key={uri}
                        dir="ltr"
                        className="break-all rounded bg-muted/60 px-2 py-1 text-left text-xs"
                      >
                        {uri}
                      </p>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {client.allowedScopes.map((scope) => (
                      <span key={scope} dir="ltr" className="rounded bg-muted px-2 py-1 text-xs">
                        {scope}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 border-t pt-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSelectedId(client.id);
                      }}
                    >
                      <Clipboard className="ml-2 h-4 w-4" />
                      اختيار لحزمة التسليم
                    </Button>
                    {!client.isPublic && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toggleReveal(client)}
                        disabled={busy}
                      >
                        {visibleSecrets[client.id] ? (
                          <EyeOff className="ml-2 h-4 w-4" />
                        ) : (
                          <Eye className="ml-2 h-4 w-4" />
                        )}
                        {visibleSecrets[client.id] ? "إخفاء السر" : "كشف Client Secret"}
                      </Button>
                    )}
                    {!client.isPublic && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => rotate(client)}
                        disabled={busy}
                      >
                        <RefreshCw className="ml-2 h-4 w-4" />
                        تدوير السر
                      </Button>
                    )}
                  </div>
                  {selectedClient?.id === client.id && (
                    <p className="flex items-center gap-1 text-xs text-primary">
                      <Check className="h-3.5 w-3.5" />
                      محدد في حزمة التسليم أدناه
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle
          title="عملاء البيئة القديمة"
          subtitle="يمكن نقل تسجيلات Modrator وKassebni من Environment Variables إلى قاعدة البيانات مع الحفاظ على Client ID والسر وروابط العودة."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          {data.legacyClients.map((client) => (
            <Card key={client.appId}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{client.name}</h3>
                  {client.imported ? (
                    <span className="text-xs text-primary">مُدار من قاعدة البيانات</span>
                  ) : (
                    <span className="text-xs text-muted-foreground">من Environment Variables</span>
                  )}
                </div>
                <CopyField
                  label="Client ID الحالي"
                  value={client.clientId}
                  onCopy={() => copyValue(client.clientId, "Client ID")}
                />
                <p className="text-xs text-muted-foreground">
                  {client.redirectUris.length
                    ? `${client.redirectUris.length} Redirect URI مسجل · `
                    : "لا توجد Redirect URI مضبوطة · "}
                  {client.hasConfiguredSecret ? "سر العميل مضبوط." : "لا يوجد سر مضبوط."}
                </p>
                {!client.imported && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !client.redirectUris.length}
                    onClick={() => importLegacy(client.appId)}
                  >
                    {busy && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}نقل للإدارة
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {selectedClient && transferBundle && (
        <section className="space-y-3">
          <SectionTitle
            title="حزمة الربط الجاهزة للتسليم"
            subtitle="تُبنى من الـ Issuer والـ Metadata الفعليين والتسجيل المختار؛ Client Secret لا يُضمَّن إلا بعد كشفه صراحة."
          />
          <Card>
            <CardContent className="space-y-4 p-4 md:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold">{selectedClient.name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {selectedClient.isActive
                      ? "التسجيل فعال"
                      : "التسجيل معطل — لا تسلّم هذه الحزمة قبل تفعيله"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    aria-label="اختر التطبيق الطرفي"
                    value={selectedClient.id}
                    onChange={(event) => setSelectedId(event.target.value)}
                  >
                    {data.clients.map((client) => (
                      <option key={client.id} value={client.id}>
                        {client.name} {client.isActive ? "" : "(معطل)"}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyValue(JSON.stringify(transferBundle, null, 2), "حزمة الربط")}
                  >
                    <Copy className="ml-2 h-4 w-4" />
                    نسخ الحزمة
                  </Button>
                </div>
              </div>
              {!selectedClient.isPublic && !displayedSecret && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                  <AlertTriangle className="ml-2 inline h-4 w-4" />
                  الحزمة لا تشمل Client Secret بعد. اكشف السر لهذا العرض لإكمالها، أو سلّمه منفصلًا
                  عبر قناة آمنة.
                </div>
              )}
              <div className="space-y-3">
                {Object.entries({
                  "Base URL / Issuer": data.issuer!,
                  "Authorization URL": transferBundle.authorization_url,
                  "Token URL": transferBundle.token_url,
                  "Revoke URL": transferBundle.revocation_url,
                  "Discovery URL": transferBundle.discovery_url,
                  "Client ID": selectedClient.clientId,
                  "Redirect URI(s)": selectedClient.redirectUris.join("\n"),
                  Scopes: selectedClient.allowedScopes.join(" "),
                  PKCE: "Required — S256",
                  "Token Endpoint Auth": transferBundle.token_endpoint_auth_methods.join(" / "),
                }).map(([label, value]) => (
                  <CopyField
                    key={label}
                    label={label}
                    value={value}
                    onCopy={() => copyValue(value, label)}
                  />
                ))}
                {displayedSecret && (
                  <CopyField
                    label="Client Secret"
                    value={displayedSecret}
                    secret
                    onCopy={() => copyValue(displayedSecret, "Client Secret")}
                  />
                )}
              </div>
              <pre
                className="max-h-72 overflow-auto rounded-lg bg-muted p-4 text-left text-xs"
                dir="ltr"
              >
                {JSON.stringify(transferBundle, null, 2)}
              </pre>
              <p className="text-xs text-muted-foreground">
                رمز التفويض يتطلب تسجيل دخول المستخدم وموافقته. Redirect URI يجب أن يطابق أحد
                الروابط المسجلة حرفيًا. لا تسجّل الأسرار في سجلات التطبيق أو المحادثات العامة.
              </p>
            </CardContent>
          </Card>
        </section>
      )}

      <div className="flex items-start gap-2 rounded-lg border p-3 text-xs text-muted-foreground">
        <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
        <p>
          تُفحص صلاحية الأدمن لكل وظيفة خادمية بواسطة Supabase RPC، ولا تكفي حماية القائمة أو المسار.
          جدول العملاء محجوب عن أدوار anon وauthenticated بسياسات RLS؛ الأسرار محفوظة AES‑GCM ومعها
          بصمة تحقق فقط، وسجلات التدقيق لا تحتوي على السر.
        </p>
      </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function CopyField({
  label,
  value,
  onCopy,
  secret = false,
}: {
  label: string;
  value: string;
  onCopy: () => void;
  secret?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-background p-2">
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-[11px] font-medium text-muted-foreground">{label}</p>
        <p dir="ltr" className={`break-all text-left text-xs ${secret ? "font-mono" : ""}`}>
          {value}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`نسخ ${label}`}
        title={`نسخ ${label}`}
        onClick={onCopy}
        className="shrink-0"
      >
        <Copy className="h-4 w-4" />
      </Button>
    </div>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("ar-EG", { dateStyle: "medium" });
}

function messageForError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("oauth_client_name_invalid"))
    return "اسم التطبيق مطلوب ويجب ألا يتجاوز 100 حرف.";
  if (message.includes("oauth_client_description_invalid")) return "الوصف أطول من المسموح.";
  if (message.includes("oauth_client_redirect_uri_invalid"))
    return "أدخل Redirect URI صالحًا واحدًا على الأقل (HTTPS في الإنتاج) وبحد أقصى 20.";
  if (message.includes("oauth_client_scope_invalid"))
    return "اختر صلاحية صحيحة واحدة على الأقل من القائمة.";
  if (message.includes("oauth_legacy_redirect_uri_missing"))
    return "تعذر النقل لأن إعداد Redirect URI لهذا التطبيق غير موجود في بيئة التشغيل.";
  if (message.includes("oauth_legacy_client_id_already_registered"))
    return "Client ID هذا مستخدم في تسجيل آخر.";
  if (message.includes("oauth_public_client_has_no_secret"))
    return "التطبيق العام لا يملك Client Secret لتدويره.";
  if (message.includes("missing_oauth_encryption_key"))
    return "مفتاح OAUTH_TOKEN_ENCRYPTION_KEY غير مضبوط على الخادم.";
  if (message.includes("oauth_client_not_found")) return "التسجيل غير موجود أو تمت إزالته.";
  return "تعذر تنفيذ العملية. تحقق من الإعدادات ثم أعد المحاولة.";
}
