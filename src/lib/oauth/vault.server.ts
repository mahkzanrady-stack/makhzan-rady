import { supabaseAdmin } from "@/integrations/supabase/client.server";

const OAUTH_VAULT_NAMES = [
  "DAFTER_APP_URL",
  "DAFTER_MODRATOR_REDIRECT_URI",
  "MODRATOR_APP_ORIGIN",
  "MODRATOR_AUTHORIZE_URL",
  "MODRATOR_TOKEN_URL",
  "MODRATOR_USERINFO_URL",
  "MODRATOR_REVOKE_URL",
  "MODRATOR_WEBHOOK_URL",
  "MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL",
  "MODRATOR_WEBHOOK_SECRET",
  "MODRATOR_CLIENT_ID",
  "MODRATOR_CLIENT_SECRET",
  "OAUTH_ENCRYPTION_KEY_VERSION",
  "OAUTH_ENCRYPTION_KEY_V1",
  "OAUTH_ENCRYPTION_KEY_V2",
  "OAUTH_ENCRYPTION_KEY_V3",
  "OAUTH_ENCRYPTION_KEY_V4",
  "OAUTH_ENCRYPTION_KEY_V5",
] as const;

type OAuthVaultName = (typeof OAUTH_VAULT_NAMES)[number];

let cachedSecrets: { expiresAt: number; values: Record<string, string> } | null = null;

export async function readOAuthVaultSecrets(): Promise<Record<string, string>> {
  if (cachedSecrets && cachedSecrets.expiresAt > Date.now()) return cachedSecrets.values;

  const environmentValues = Object.fromEntries(
    OAUTH_VAULT_NAMES.flatMap((name) => {
      const value = process.env[name];
      return value ? [[name, value]] : [];
    }),
  );
  if (process.env["NODE_ENV"] === "test" || process.env["VITEST"] === "true")
    return environmentValues;

  const rpcClient = supabaseAdmin as unknown as {
    rpc: (
      functionName: string,
      args: { p_names: string[] },
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  let vaultValues: Record<string, string> = {};
  try {
    const { data, error } = await rpcClient.rpc("get_oauth_vault_secrets", {
      p_names: [...OAUTH_VAULT_NAMES],
    });
    if (!error && data && typeof data === "object" && !Array.isArray(data)) {
      for (const [name, value] of Object.entries(data as Record<string, unknown>)) {
        if (typeof value === "string" && value.length > 0) vaultValues[name] = value;
      }
    }
  } catch {
    vaultValues = {};
  }
  const values: Record<string, string> = { ...environmentValues, ...vaultValues };
  cachedSecrets = { expiresAt: Date.now() + 30_000, values };
  return values;
}

export async function requiredOAuthVaultSecret(name: string): Promise<string> {
  const value = (await readOAuthVaultSecrets())[name]?.trim();
  if (!value) throw new Error("oauth_vault_secret_not_configured");
  return value;
}

export async function optionalOAuthVaultSecret(name: string): Promise<string | undefined> {
  const value = (await readOAuthVaultSecrets())[name]?.trim();
  return value || undefined;
}

export function clearOAuthVaultCacheForTests() {
  cachedSecrets = null;
}
