// Central registry of external integration apps (browser + server safe).
// This file must never import any `.server.ts` module or read secrets.

export type IntegrationAppRole = "provider" | "dual" | "consumer";

export type IntegrationSecretFieldType = "url" | "text" | "password";

export interface IntegrationExternalField {
  name: string;
  type: IntegrationSecretFieldType;
  label: string;
}

export interface IntegrationDerivedUrls {
  app_origin: string;
  [key: string]: string;
}

export interface IntegrationAppConfig {
  slug: string;
  name: string;
  role: IntegrationAppRole;
  generatedSecrets: string[];
  externalFields: IntegrationExternalField[];
  deriveUrls: (origin: string) => IntegrationDerivedUrls;
}

export const INTEGRATION_VAULT_SECRET_WHITELIST = [
  "DAFTER_APP_URL",
  "DAFTER_MODRATOR_REDIRECT_URI",
  "SYSTEM_DISPATCH_SECRET",
  "KASSEBNI_APP_ORIGIN",
  "KASSEBNI_WEBHOOK_URL",
  "KASSEBNI_WEBHOOK_SECRET",
  "KASSEBNI_CLIENT_ID",
  "KASSEBNI_CLIENT_SECRET",
  "KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL",
  "MODRATOR_APP_ORIGIN",
  "MODRATOR_WEBHOOK_URL",
  "MODRATOR_WEBHOOK_SECRET",
  "MODRATOR_CLIENT_ID",
  "MODRATOR_CLIENT_SECRET",
  "MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL",
] as const;

export const INTEGRATION_APPS_REGISTRY: IntegrationAppConfig[] = [
  {
    slug: "kassebni",
    name: "كسبني (Kassebni)",
    role: "provider",
    generatedSecrets: ["KASSEBNI_WEBHOOK_SECRET"],
    externalFields: [
      {
        name: "SYSTEM_DISPATCH_SECRET",
        type: "password",
        label: "رمز الإرسال المشترك (يُكتب يدويًا ويُرسَل من التطبيق الآخر)",
      },
      { name: "KASSEBNI_APP_ORIGIN", type: "url", label: "أصل تطبيق كسبني" },
      { name: "KASSEBNI_WEBHOOK_URL", type: "url", label: "رابط Webhook كسبني" },
      {
        name: "KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL",
        type: "url",
        label: "رابط كتالوج التوصيل في كسبني",
      },
    ],
    deriveUrls: (origin) => ({
      app_origin: origin,
      authorize_url: `${origin}/oauth/authorize`,
      token_url: `${origin}/api/public/oauth/token`,
      delivery_catalog_url: `${origin}/api/public/integrations/v1/delivery-catalog`,
      orders_url: `${origin}/api/public/integrations/v1/orders`,
      merchants_events_url: `${origin}/api/public/integrations/v1/merchants/events`,
      inventory_events_url: `${origin}/api/public/integrations/v1/inventory/events`,
      balances_events_url: `${origin}/api/public/integrations/v1/balances/events`,
      commissions_events_url: `${origin}/api/public/integrations/v1/commissions/events`,
      dispatch_url: `${origin}/api/public/integrations/v1/dispatch?app=kassebni`,
    }),
  },
  {
    slug: "modrator",
    name: "مودريتور (Modrator)",
    role: "dual",
    generatedSecrets: ["MODRATOR_WEBHOOK_SECRET"],
    externalFields: [
      {
        name: "SYSTEM_DISPATCH_SECRET",
        type: "password",
        label: "رمز الإرسال المشترك (يُكتب يدويًا ويُرسَل من التطبيق الآخر)",
      },
      { name: "MODRATOR_APP_ORIGIN", type: "url", label: "أصل تطبيق Modrator" },
      { name: "MODRATOR_CLIENT_ID", type: "text", label: "معرّف العميل (Client ID)" },
      { name: "MODRATOR_CLIENT_SECRET", type: "password", label: "سر العميل (Client Secret)" },
      { name: "MODRATOR_WEBHOOK_URL", type: "url", label: "رابط Webhook Modrator" },
    ],
    deriveUrls: (origin) => ({
      app_origin: origin,
      // Verified against the real route tree: src/routes/oauth/callback.tsx
      // (modrator-client.server.ts also enforces this exact pathname).
      redirect_uri: `${origin}/oauth/callback`,
      delivery_catalog_url: `${origin}/api/public/integrations/modrator/delivery-catalog`,
      orders_url: `${origin}/api/public/integrations/modrator/orders`,
      dispatch_url: `${origin}/api/public/integrations/modrator/dispatch`,
      webhook_secret_url: `${origin}/api/public/integrations/modrator/webhook-secret`,
    }),
  },
];

export function getIntegrationAppConfig(slug: string): IntegrationAppConfig | undefined {
  return INTEGRATION_APPS_REGISTRY.find((app) => app.slug === slug);
}

export function isAllowedSecretName(name: string): boolean {
  return (INTEGRATION_VAULT_SECRET_WHITELIST as readonly string[]).includes(name);
}

export function isGeneratedSecretName(slug: string, name: string): boolean {
  const app = getIntegrationAppConfig(slug);
  return Boolean(app && app.generatedSecrets.includes(name));
}

export function isExternalSecretName(slug: string, name: string): boolean {
  const app = getIntegrationAppConfig(slug);
  return Boolean(app && app.externalFields.some((field) => field.name === name));
}
