import { describe, expect, it } from "vitest";
import {
  INTEGRATION_APPS_REGISTRY,
  getIntegrationAppConfig,
  isAllowedSecretName,
  isExternalSecretName,
  isGeneratedSecretName,
} from "./app-registry";
import { classifyInboxResult, classifyOutboxStatus } from "./hub-classify";

describe("INTEGRATION_APPS_REGISTRY", () => {
  it("contains kassebni and modrator with the required secret groups", () => {
    const slugs = INTEGRATION_APPS_REGISTRY.map((app) => app.slug);
    expect(slugs).toContain("kassebni");
    expect(slugs).toContain("modrator");

    const kassebni = getIntegrationAppConfig("kassebni");
    expect(kassebni?.generatedSecrets).toEqual(
      expect.arrayContaining(["KASSEBNI_WEBHOOK_SECRET"]),
    );
    expect(kassebni?.externalFields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        "SYSTEM_DISPATCH_SECRET",
        "KASSEBNI_APP_ORIGIN",
        "KASSEBNI_WEBHOOK_URL",
        "KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL",
      ]),
    );

    const modrator = getIntegrationAppConfig("modrator");
    expect(modrator?.generatedSecrets).toEqual(
      expect.arrayContaining(["MODRATOR_WEBHOOK_SECRET"]),
    );
    expect(modrator?.externalFields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        "SYSTEM_DISPATCH_SECRET",
        "MODRATOR_APP_ORIGIN",
        "MODRATOR_CLIENT_ID",
        "MODRATOR_CLIENT_SECRET",
        "MODRATOR_WEBHOOK_URL",
      ]),
    );
  });

  it("derives all URLs from the given origin and follows domain changes", () => {
    const kassebni = getIntegrationAppConfig("kassebni");
    const a = kassebni!.deriveUrls("https://a.example.com");
    expect(a['authorize_url']).toBe("https://a.example.com/oauth/authorize");
    expect(a['token_url']).toBe("https://a.example.com/api/public/oauth/token");
    expect(a['dispatch_url']).toBe(
      "https://a.example.com/api/public/integrations/v1/dispatch?app=kassebni",
    );

    const b = kassebni!.deriveUrls("https://b.example.com");
    expect(b['authorize_url']).toBe("https://b.example.com/oauth/authorize");
    expect(b['orders_url']).toBe("https://b.example.com/api/public/integrations/v1/orders");
    expect(b['app_origin']).toBe("https://b.example.com");

    const modrator = getIntegrationAppConfig("modrator");
    const m = modrator!.deriveUrls("https://a.example.com");
    expect(m['redirect_uri']).toBe("https://a.example.com/oauth/callback");
    expect(m['delivery_catalog_url']).toBe(
      "https://a.example.com/api/public/integrations/modrator/delivery-catalog",
    );
    expect(m['webhook_secret_url']).toBe(
      "https://a.example.com/api/public/integrations/modrator/webhook-secret",
    );
    const m2 = modrator!.deriveUrls("https://b.example.com");
    expect(m2['redirect_uri']).toBe("https://b.example.com/oauth/callback");
  });
});

describe("secret name guards", () => {
  it("accepts only whitelisted names", () => {
    expect(isAllowedSecretName("KASSEBNI_WEBHOOK_SECRET")).toBe(true);
    expect(isAllowedSecretName("SYSTEM_DISPATCH_SECRET")).toBe(true);
    expect(isAllowedSecretName("MODRATOR_CLIENT_SECRET")).toBe(true);
    expect(isAllowedSecretName("DAFTER_APP_URL")).toBe(true);
    expect(isAllowedSecretName("NOT_ALLOWED")).toBe(false);
    expect(isAllowedSecretName("SUPABASE_SERVICE_ROLE_KEY")).toBe(false);
    expect(isAllowedSecretName("")).toBe(false);
  });

  it("separates generated and external secrets per app", () => {
    expect(isGeneratedSecretName("kassebni", "KASSEBNI_WEBHOOK_SECRET")).toBe(true);
    expect(isGeneratedSecretName("kassebni", "SYSTEM_DISPATCH_SECRET")).toBe(false);
    expect(isExternalSecretName("kassebni", "SYSTEM_DISPATCH_SECRET")).toBe(true);
    expect(isExternalSecretName("modrator", "SYSTEM_DISPATCH_SECRET")).toBe(true);
    expect(isGeneratedSecretName("kassebni", "KASSEBNI_APP_ORIGIN")).toBe(false);
    expect(isGeneratedSecretName("modrator", "MODRATOR_WEBHOOK_SECRET")).toBe(true);
    expect(isGeneratedSecretName("modrator", "MODRATOR_CLIENT_SECRET")).toBe(false);
    expect(isGeneratedSecretName("unknown-app", "SYSTEM_DISPATCH_SECRET")).toBe(false);

    expect(isExternalSecretName("kassebni", "KASSEBNI_APP_ORIGIN")).toBe(true);
    expect(isExternalSecretName("kassebni", "MODRATOR_APP_ORIGIN")).toBe(false);
    expect(isExternalSecretName("modrator", "MODRATOR_CLIENT_ID")).toBe(true);
    expect(isExternalSecretName("modrator", "MODRATOR_CLIENT_SECRET")).toBe(true);
    expect(isExternalSecretName("unknown-app", "MODRATOR_CLIENT_ID")).toBe(false);
  });
});

describe("classifyInboxResult", () => {
  it("marks null result as pending", () => {
    expect(classifyInboxResult(null)).toEqual({
      outcome: "pending",
      label: "قيد المعالجة",
      detail: null,
    });
  });

  it("marks ok results as success, including duplicate and ignored variants", () => {
    expect(classifyInboxResult({ ok: true })).toEqual({
      outcome: "success",
      label: "ناجحة",
      detail: null,
    });
    expect(classifyInboxResult({ ok: true, duplicate: true }).label).toBe("ناجحة (مكررة)");
    expect(classifyInboxResult({ ok: true, ignored: true }).label).toBe("ناجحة (تم تجاهلها)");
  });

  it("marks failures with the error detail", () => {
    expect(classifyInboxResult({ ok: false, error: "boom" })).toEqual({
      outcome: "failed",
      label: "فاشلة",
      detail: "boom",
    });
    expect(classifyInboxResult({}).detail).toBeNull();
  });
});

describe("classifyOutboxStatus", () => {
  it("maps every outbox status", () => {
    expect(classifyOutboxStatus("delivered", null)).toEqual({
      outcome: "success",
      label: "ناجحة",
      detail: null,
    });
    expect(classifyOutboxStatus("failed", "timeout")).toEqual({
      outcome: "failed",
      label: "فاشلة",
      detail: "timeout",
    });
    expect(classifyOutboxStatus("dead_letter", "gone")).toEqual({
      outcome: "failed",
      label: "فاشلة",
      detail: "gone",
    });
    expect(classifyOutboxStatus("processing", null)).toEqual({
      outcome: "pending",
      label: "جارٍ الإرسال",
      detail: null,
    });
    expect(classifyOutboxStatus("pending", null)).toEqual({
      outcome: "pending",
      label: "في الانتظار",
      detail: null,
    });
  });
});

describe("settings output shape (no secret values)", () => {
  it("exposes only status metadata per secret, never values", async () => {
    // The settings builder in hub.server.ts maps every secret to
    // { name, kind, configured, source, updated_at }. Guard that contract
    // here by asserting the registry only declares names/kinds, and that
    // no registry entry carries a secret value field.
    for (const app of INTEGRATION_APPS_REGISTRY) {
      const serialized = JSON.stringify(app);
      expect(serialized).not.toContain("configured");
      expect(serialized).not.toMatch(/secret_value|p_secret/i);
      for (const name of app.generatedSecrets) {
        expect(isAllowedSecretName(name)).toBe(true);
      }
      for (const field of app.externalFields) {
        expect(isAllowedSecretName(field.name)).toBe(true);
        expect(["url", "text", "password"]).toContain(field.type);
      }
    }
  });
});
