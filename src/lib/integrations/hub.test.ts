import { describe, expect, it } from "vitest";
import {
  INTEGRATION_APPS_REGISTRY,
  INTEGRATION_VAULT_SECRET_WHITELIST,
  getIntegrationAppConfig,
  isAllowedSecretName,
  isExternalSecretName,
  isGeneratedSecretName,
  splitDerivedUrlsByRole,
} from "./app-registry";
import { classifyInboxResult, classifyOutboxStatus } from "./hub-classify";

describe("INTEGRATION_APPS_REGISTRY", () => {
  it("contains kassebni and modrator with the required secret groups", () => {
    const slugs = INTEGRATION_APPS_REGISTRY.map((app) => app.slug);
    expect(slugs).toContain("kassebni");
    expect(slugs).toContain("modrator");

    const kassebni = getIntegrationAppConfig("kassebni");
    expect(kassebni?.role).toBe("dual");
    expect(kassebni?.generatedSecrets).toEqual(
      expect.arrayContaining(["KASSEBNI_WEBHOOK_SECRET", "SYSTEM_DISPATCH_SECRET"]),
    );
    expect(kassebni?.externalFields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        "KASSEBNI_APP_ORIGIN",
        "KASSEBNI_CLIENT_ID",
        "KASSEBNI_CLIENT_SECRET",
        "KASSEBNI_WEBHOOK_URL",
        "KASSEBNI_DELIVERY_CATALOG_WEBHOOK_URL",
      ]),
    );

    const modrator = getIntegrationAppConfig("modrator");
    expect(modrator?.generatedSecrets).toEqual(
      expect.arrayContaining(["MODRATOR_WEBHOOK_SECRET", "SYSTEM_DISPATCH_SECRET"]),
    );
    expect(modrator?.externalFields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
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
    expect(a['userinfo_url']).toBe("https://a.example.com/api/public/oauth/userinfo");
    expect(a['revoke_url']).toBe("https://a.example.com/api/public/oauth/revoke");
    expect(a['metadata_url']).toBe(
      "https://a.example.com/.well-known/oauth-authorization-server",
    );
    expect(a['redirect_uri']).toBe("https://a.example.com/oauth/callback");
    expect(a['dispatch_url']).toBe(
      "https://a.example.com/api/public/integrations/v1/dispatch?app=kassebni",
    );

    const b = kassebni!.deriveUrls("https://b.example.com");
    expect(b['authorize_url']).toBe("https://b.example.com/oauth/authorize");
    expect(b['orders_url']).toBe("https://b.example.com/api/public/integrations/v1/orders");
    expect(b['app_origin']).toBe("https://b.example.com");

    const modrator = getIntegrationAppConfig("modrator");
    const m = modrator!.deriveUrls("https://a.example.com");
    expect(m['authorize_url']).toBe("https://a.example.com/oauth/authorize");
    expect(m['token_url']).toBe("https://a.example.com/api/public/oauth/token");
    expect(m['userinfo_url']).toBe("https://a.example.com/api/public/oauth/userinfo");
    expect(m['revoke_url']).toBe("https://a.example.com/api/public/oauth/revoke");
    expect(m['metadata_url']).toBe(
      "https://a.example.com/.well-known/oauth-authorization-server",
    );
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

  it("whitelist matches the dual-role names (15 current + redirect/endpoints)", () => {
    expect(INTEGRATION_VAULT_SECRET_WHITELIST).toEqual(
      expect.arrayContaining([
        "DAFTER_KASSEBNI_REDIRECT_URI",
        "KASSEBNI_AUTHORIZE_URL",
        "KASSEBNI_TOKEN_URL",
        "KASSEBNI_USERINFO_URL",
        "KASSEBNI_REVOKE_URL",
        "MODRATOR_AUTHORIZE_URL",
        "MODRATOR_TOKEN_URL",
        "MODRATOR_USERINFO_URL",
        "MODRATOR_REVOKE_URL",
      ]),
    );
    expect(isAllowedSecretName("DAFTER_KASSEBNI_REDIRECT_URI")).toBe(true);
    expect(isAllowedSecretName("KASSEBNI_TOKEN_URL")).toBe(true);
    expect(isAllowedSecretName("MODRATOR_REVOKE_URL")).toBe(true);
    expect(isExternalSecretName("kassebni", "KASSEBNI_CLIENT_SECRET")).toBe(true);
    expect(isExternalSecretName("kassebni", "KASSEBNI_CLIENT_ID")).toBe(true);
  });

  it("splitDerivedUrlsByRole puts redirect_uri in clientUrls only", () => {
    const kassebni = getIntegrationAppConfig("kassebni")!;
    const urls = kassebni.deriveUrls("https://a.example.com");
    const { clientUrls, providerUrls } = splitDerivedUrlsByRole(urls);
    expect(clientUrls["redirect_uri"]).toBe("https://a.example.com/oauth/callback");
    expect(clientUrls.app_origin).toBe("https://a.example.com");
    expect(providerUrls).not.toHaveProperty("redirect_uri");
    expect(providerUrls["authorize_url"]).toBe("https://a.example.com/oauth/authorize");
    expect(providerUrls["token_url"]).toBe("https://a.example.com/api/public/oauth/token");
    expect(providerUrls["userinfo_url"]).toBe("https://a.example.com/api/public/oauth/userinfo");
    expect(providerUrls["revoke_url"]).toBe("https://a.example.com/api/public/oauth/revoke");
    expect(providerUrls["metadata_url"]).toBe(
      "https://a.example.com/.well-known/oauth-authorization-server",
    );
    expect(providerUrls["dispatch_url"]).toContain("/dispatch?app=kassebni");

    const modrator = getIntegrationAppConfig("modrator")!;
    const m = splitDerivedUrlsByRole(modrator.deriveUrls("https://a.example.com"));
    expect(m.clientUrls["redirect_uri"]).toBe("https://a.example.com/oauth/callback");
    expect(m.providerUrls).not.toHaveProperty("redirect_uri");
    expect(m.providerUrls["webhook_secret_url"]).toBe(
      "https://a.example.com/api/public/integrations/modrator/webhook-secret",
    );
  });

  it("separates generated and external secrets per app", () => {
    expect(isGeneratedSecretName("kassebni", "KASSEBNI_WEBHOOK_SECRET")).toBe(true);
    expect(isGeneratedSecretName("kassebni", "SYSTEM_DISPATCH_SECRET")).toBe(true);
    expect(isExternalSecretName("kassebni", "SYSTEM_DISPATCH_SECRET")).toBe(false);
    expect(isGeneratedSecretName("modrator", "SYSTEM_DISPATCH_SECRET")).toBe(true);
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
  it("getHubAppSettings never returns stored secret values", async () => {
    // Real call through hub.server with mocked supabaseAdmin + vault readers.
    // Planted secret values must not appear anywhere in the returned object.
    const planted = [
      "PLANTED-KASSEBNI-WEBHOOK-SECRET-VALUE",
      "PLANTED-DISPATCH-SECRET-VALUE",
      "PLANTED-KASSEBNI-CLIENT-SECRET-VALUE",
    ];

    const { vi } = await import("vitest");
    vi.resetModules();

    vi.doMock("@/integrations/supabase/client.server", () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: null, error: null }),
        rpc: async (fn: string) => {
          if (fn === "integration_vault_list_secret_names") {
            return {
              data: [
                { name: "KASSEBNI_WEBHOOK_SECRET", updated_at: "2026-12-27T00:00:00Z" },
                { name: "SYSTEM_DISPATCH_SECRET", updated_at: "2026-12-27T00:00:00Z" },
              ],
              error: null,
            };
          }
          return { data: null, error: null };
        },
      };
      const from = () => ({
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => ({ data: [], error: null }),
      });
      return {
        supabaseAdmin: {
          from,
          rpc: chain.rpc,
        },
      };
    });

    vi.doMock("@/lib/oauth/vault.server", () => ({
      clearOAuthVaultCache: () => undefined,
      optionalOAuthVaultSecret: async () => undefined,
      readOAuthVaultSecrets: async () => ({
        KASSEBNI_WEBHOOK_SECRET: planted[0],
        SYSTEM_DISPATCH_SECRET: planted[1],
        KASSEBNI_CLIENT_SECRET: planted[2],
        KASSEBNI_APP_ORIGIN: "https://kassebni.example.com",
      }),
    }));

    const { getHubAppSettings } = await import("./hub.server");
    const result = await getHubAppSettings("kassebni", "https://dafter.example.com");

    const serialized = JSON.stringify(result);
    for (const secretValue of planted) {
      expect(serialized).not.toContain(secretValue);
    }
    expect(result.ok).toBe(true);
    expect(result.app.slug).toBe("kassebni");
    for (const secret of result.secrets) {
      expect(Object.keys(secret).sort()).toEqual(
        ["configured", "kind", "name", "source", "updated_at"].sort(),
      );
      expect(secret).not.toHaveProperty("value");
    }
    expect(result.secrets.find((s) => s.name === "SYSTEM_DISPATCH_SECRET")?.kind).toBe("generated");
    vi.doUnmock("@/integrations/supabase/client.server");
    vi.doUnmock("@/lib/oauth/vault.server");
    vi.resetModules();
  });
});
