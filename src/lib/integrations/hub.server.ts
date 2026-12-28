// Server-only hub logic. Callers must verify the admin role first
// (see hub.functions.ts). Secret VALUES are never returned here except
// for a freshly generated secret, returned exactly once to the caller.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  clearOAuthVaultCache,
  optionalOAuthVaultSecret,
  readOAuthVaultSecrets,
} from "@/lib/oauth/vault.server";
import {
  INTEGRATION_APPS_REGISTRY,
  getIntegrationAppConfig,
  isExternalSecretName,
  isGeneratedSecretName,
} from "./app-registry";
import { classifyInboxResult, classifyOutboxStatus } from "./hub-classify";

export type HubSecretSource = "vault" | "env" | "none";

export interface HubOAuthClientSummary {
  id: string;
  clientId: string;
  name: string;
  redirectUris: string[];
  allowedScopes: string[];
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface HubSecretStatus {
  name: string;
  kind: "generated" | "external";
  configured: boolean;
  source: HubSecretSource;
  updated_at: string | null;
}

export interface HubAppStatus {
  slug: string;
  connected: boolean;
  updated_at: string | null;
  providerConnected?: boolean;
  clientConnected?: boolean;
}

export interface HubOperationEntry {
  direction: "receive" | "send";
  eventType: string;
  occurredAt: string | null;
  outcome: "success" | "failed" | "pending";
  label: string;
  detail: string | null;
}

async function rpcListSecretNames(names: string[]): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>();
  if (names.length === 0) return found;
  const rpcClient = supabaseAdmin as unknown as {
    rpc: (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  try {
    const { data, error } = await rpcClient.rpc("integration_vault_list_secret_names", {
      p_names: names,
    });
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<Record<string, unknown>>) {
        const name = typeof row["name"] === "string" ? row["name"] : null;
        if (name) {
          found.set(name, typeof row["updated_at"] === "string" ? row["updated_at"] : null);
        }
      }
    }
  } catch {
    // Fall through: env fallback below still reports configured state.
  }
  return found;
}

export async function getHubAppStatuses(): Promise<Record<string, HubAppStatus>> {
  const statuses: Record<string, HubAppStatus> = {};

  const { data: apps } = await supabaseAdmin
    .from("integration_apps")
    .select("id, slug")
    .limit(50);
  const appIdBySlug = new Map<string, string>();
  for (const app of apps ?? []) {
    if (app && typeof app.slug === "string" && typeof app.id === "string") {
      appIdBySlug.set(app.slug, app.id);
    }
  }

  for (const app of INTEGRATION_APPS_REGISTRY) {
    const appId = appIdBySlug.get(app.slug);
    let connected = false;
    let updatedAt: string | null = null;
    let providerConnected = false;
    let clientConnected = false;

    if (appId) {
      const { data: installation } = await supabaseAdmin
        .from("integration_installations")
        .select("updated_at")
        .eq("app_id", appId)
        .eq("status", "active")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (installation) {
        connected = true;
        providerConnected = true;
        updatedAt =
          typeof installation.updated_at === "string" ? installation.updated_at : null;
      }
    }

    if (app.role === "dual") {
      const { data: connection } = await supabaseAdmin
        .from("oauth_user_connections")
        .select("updated_at")
        .eq("provider", app.slug)
        .eq("status", "active")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (connection) {
        connected = true;
        clientConnected = true;
        if (!updatedAt) {
          updatedAt = typeof connection.updated_at === "string" ? connection.updated_at : null;
        }
      }
    }

    statuses[app.slug] = {
      slug: app.slug,
      connected,
      updated_at: updatedAt,
      ...(app.role === "dual" ? { providerConnected, clientConnected } : {}),
    };
  }

  return statuses;
}

async function resolveIntegrationAppId(appSlug: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from("integration_apps")
    .select("id")
    .eq("slug", appSlug)
    .limit(1)
    .maybeSingle();
  if (error || !data || typeof data.id !== "string") {
    throw new Error(`integration_app_not_found:${appSlug}`);
  }
  return data.id;
}

// Provider side: clients registered for an app live in oauth_server_clients.
// There is no app column on that table, so a client belongs to an app when
// (a) an integration_installations row links it to the app, or (b) one of
// its redirect URIs sits on the app origin stored in Vault under the app
// row's origin_secret_name — the same origin createIntegrationProviderClient
// validates against at registration time. Case (b) makes a freshly created
// client listable/manageable before any installation exists, without
// fabricating an installation row. client_secret_hash is never selected.
export async function listHubOAuthClients(
  appSlug: string,
): Promise<HubOAuthClientSummary[]> {
  const appId = await resolveIntegrationAppId(appSlug);

  const [
    { data: installations, error: installationsError },
    { data: appData, error: appError },
  ] = await Promise.all([
    supabaseAdmin
      .from("integration_installations")
      .select("client_id")
      .eq("app_id", appId)
      .limit(200),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabaseAdmin as any)
      .from("integration_apps")
      .select("origin_secret_name")
      .eq("id", appId)
      .maybeSingle(),
  ]);
  if (installationsError || appError) throw new Error("oauth_client_list_failed");

  const installedClientIds = new Set(
    (installations ?? [])
      .map((row: { client_id?: unknown }) => row?.client_id)
      .filter((value): value is string => typeof value === "string"),
  );

  const originSecretName =
    typeof (appData as { origin_secret_name?: unknown } | null)?.origin_secret_name ===
    "string"
      ? (appData as { origin_secret_name: string }).origin_secret_name
      : "";
  const originValue = originSecretName
    ? await optionalOAuthVaultSecret(originSecretName)
    : undefined;
  let appOrigin: string | null = null;
  if (originValue) {
    try {
      appOrigin = new URL(originValue).origin;
    } catch {
      appOrigin = null;
    }
  }

  const { data: clients, error } = await supabaseAdmin
    .from("oauth_server_clients")
    .select("id,client_id,name,redirect_uris,allowed_scopes,is_active,created_at,updated_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error("oauth_client_list_failed");

  const matchesApp = (client: {
    id: string;
    redirect_uris: unknown;
  }): boolean => {
    if (installedClientIds.has(client.id)) return true;
    if (!appOrigin || !Array.isArray(client.redirect_uris)) return false;
    return client.redirect_uris.some((uri) => {
      if (typeof uri !== "string") return false;
      try {
        return new URL(uri).origin === appOrigin;
      } catch {
        return false;
      }
    });
  };

  return (clients ?? [])
    .filter(matchesApp)
    .map((client) => ({
      id: client.id,
      clientId: client.client_id,
      name: client.name,
      redirectUris: Array.isArray(client.redirect_uris) ? client.redirect_uris : [],
      allowedScopes: Array.isArray(client.allowed_scopes) ? client.allowed_scopes : [],
      isActive: Boolean(client.is_active),
      createdAt: typeof client.created_at === "string" ? client.created_at : null,
      updatedAt: typeof client.updated_at === "string" ? client.updated_at : null,
    }));
}

export async function createHubOAuthClient(input: {
  appSlug: string;
  name: string;
  redirectUri: string;
  allowedScopes?: string[];
}) {
  const { createIntegrationProviderClient } = await import(
    "@/lib/oauth/client-registration.server"
  );
  const created = await createIntegrationProviderClient({
    appSlug: input.appSlug,
    name: input.name,
    redirectUri: input.redirectUri,
    ...(input.allowedScopes && input.allowedScopes.length > 0
      ? { allowedScopes: input.allowedScopes }
      : {}),
  });
  // clientSecret is returned exactly once, to this admin caller only.
  return { clientId: created.clientId, clientSecret: created.clientSecret };
}

export async function setHubOAuthClientActive(input: {
  clientId: string;
  isActive: boolean;
}) {
  const { error } = await supabaseAdmin
    .from("oauth_server_clients")
    .update({ is_active: input.isActive, updated_at: new Date().toISOString() })
    .eq("client_id", input.clientId)
    .select("client_id")
    .maybeSingle();
  if (error) throw new Error("oauth_client_update_failed");
  return { clientId: input.clientId, isActive: input.isActive };
}

export async function getHubAppSettings(appSlug: string, requestOrigin: string) {
  const app = getIntegrationAppConfig(appSlug);
  if (!app) throw new Error("integration_app_not_found");

  const allNames = [...app.generatedSecrets, ...app.externalFields.map((f) => f.name)];
  const vaultNames = await rpcListSecretNames(allNames);
  const values = await readOAuthVaultSecrets();

  const dafterAppUrl =
    (await optionalOAuthVaultSecret("DAFTER_APP_URL")) || requestOrigin;
  const urls = app.deriveUrls(dafterAppUrl);

  const secrets: HubSecretStatus[] = [
    ...app.generatedSecrets.map((name) => toSecretStatus(name, "generated", vaultNames, values)),
    ...app.externalFields.map((field) =>
      toSecretStatus(field.name, "external", vaultNames, values),
    ),
  ];

  const statuses = await getHubAppStatuses();
  const connection = statuses[app.slug] ?? { slug: app.slug, connected: false, updated_at: null };

  // Plain serializable app metadata only — never return the registry entry
  // itself, which contains the deriveUrls function.
  return {
    ok: true as const,
    app: {
      slug: app.slug,
      name: app.name,
      role: app.role,
      generatedSecrets: [...app.generatedSecrets],
      externalFields: app.externalFields.map((f) => ({ ...f })),
    },
    urls,
    secrets,
    connection,
  };
}

function toSecretStatus(
  name: string,
  kind: "generated" | "external",
  vaultNames: Map<string, string | null>,
  values: Record<string, string>,
): HubSecretStatus {
  if (vaultNames.has(name)) {
    return {
      name,
      kind,
      configured: true,
      source: "vault",
      updated_at: vaultNames.get(name) ?? null,
    };
  }
  const envValue = values[name];
  if (typeof envValue === "string" && envValue.trim() !== "") {
    return { name, kind, configured: true, source: "env", updated_at: null };
  }
  return { name, kind, configured: false, source: "none", updated_at: null };
}

export async function generateHubSecret(appSlug: string, name: string) {
  if (!isGeneratedSecretName(appSlug, name)) {
    throw new Error("integration_secret_not_generated_for_app");
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const value = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

  const rpcClient = supabaseAdmin as unknown as {
    rpc: (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  const { error } = await rpcClient.rpc("integration_vault_upsert_secret", {
    p_name: name,
    p_secret: value,
    p_description: `Integration hub generated secret for ${appSlug}`,
  });
  if (error) throw new Error("integration_vault_upsert_failed");
  clearOAuthVaultCache();

  // The freshly generated value is returned exactly once, to this caller only.
  return { name, value };
}

export async function saveHubExternalSecrets(
  appSlug: string,
  values: Record<string, string>,
): Promise<{ saved: string[] }> {
  const app = getIntegrationAppConfig(appSlug);
  if (!app) throw new Error("integration_app_not_found");

  const accepted: Array<{ name: string; value: string }> = [];
  for (const [name, raw] of Object.entries(values ?? {})) {
    if (!isExternalSecretName(appSlug, name)) continue;
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) continue;
    const field = app.externalFields.find((f) => f.name === name);
    if (field?.type === "url") {
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        throw new Error(`integration_secret_url_invalid:${name}`);
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error(`integration_secret_url_invalid:${name}`);
      }
    }
    accepted.push({ name, value });
  }

  const rpcClient = supabaseAdmin as unknown as {
    rpc: (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  for (const item of accepted) {
    const { error } = await rpcClient.rpc("integration_vault_upsert_secret", {
      p_name: item.name,
      p_secret: item.value,
      p_description: `Integration hub external value for ${appSlug}`,
    });
    if (error) throw new Error("integration_vault_upsert_failed");
  }
  clearOAuthVaultCache();

  return { saved: accepted.map((item) => item.name) };
}

export async function deleteHubExternalSecret(appSlug: string, name: string): Promise<void> {
  if (!isExternalSecretName(appSlug, name)) {
    throw new Error("integration_secret_not_external_for_app");
  }

  const rpcClient = supabaseAdmin as unknown as {
    rpc: (
      functionName: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  const { error } = await rpcClient.rpc("integration_vault_delete_secret", { p_name: name });
  if (error) throw new Error("integration_vault_delete_failed");
  clearOAuthVaultCache();
}

export async function getHubOperationsLog(
  appSlug: string,
  limit = 50,
): Promise<HubOperationEntry[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);

  const [inboxResult, outboxResult] = await Promise.all([
    supabaseAdmin
      .from("integration_inbox_events")
      .select("event_type, result, created_at")
      .eq("app_slug", appSlug)
      .order("created_at", { ascending: false })
      .limit(safeLimit),
    supabaseAdmin
      .from("integration_outbox_events")
      .select("event_type, status, last_error, created_at")
      .eq("app_slug", appSlug)
      .order("created_at", { ascending: false })
      .limit(safeLimit),
  ]);

  const entries: HubOperationEntry[] = [];

  for (const row of inboxResult.data ?? []) {
    const rawResult = (row?.result ?? null) as
      | { ok?: unknown; duplicate?: unknown; ignored?: unknown; error?: unknown }
      | null;
    const classification = classifyInboxResult(rawResult);
    entries.push({
      direction: "receive",
      eventType: typeof row?.event_type === "string" ? row.event_type : "unknown",
      occurredAt: typeof row?.created_at === "string" ? row.created_at : null,
      ...classification,
    });
  }

  for (const row of outboxResult.data ?? []) {
    const classification = classifyOutboxStatus(
      typeof row?.status === "string" ? row.status : null,
      typeof row?.last_error === "string" ? row.last_error : null,
    );
    entries.push({
      direction: "send",
      eventType: typeof row?.event_type === "string" ? row.event_type : "unknown",
      occurredAt: typeof row?.created_at === "string" ? row.created_at : null,
      ...classification,
    });
  }

  entries.sort((a, b) => {
    const at = a.occurredAt ? Date.parse(a.occurredAt) : 0;
    const bt = b.occurredAt ? Date.parse(b.occurredAt) : 0;
    return bt - at;
  });

  return entries.slice(0, safeLimit);
}
