import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/admin.functions";
import { APPROVED_APP_IDS, OAUTH_SCOPES } from "./apps";
import {
  createManagedOAuthClient,
  importLegacyOAuthClient,
  listManagedOAuthClients,
  revealManagedOAuthClientSecret,
  rotateManagedOAuthClientSecret,
  updateManagedOAuthClient,
} from "./admin.server";
import {
  getOAuthServerMetadata,
  getOAuthScopeDescriptions,
  resolveOAuthIssuer,
} from "./metadata.server";
import { getApprovedAppConfig, getOAuthEncryptionKeyStatus } from "./registry.server";
import { getAdminDb } from "./workspace.server";

const requireOAuthAdmin = requireAdmin;

const clientSettingsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(300).default(""),
  redirectUris: z.array(z.string().trim().min(1).max(2048)).min(1).max(20),
  allowedScopes: z.array(z.enum(OAUTH_SCOPES)).min(1).max(OAUTH_SCOPES.length),
  isActive: z.boolean().default(true),
  isPublic: z.boolean().default(false),
});
const clientIdSchema = z.object({ id: z.string().uuid() });
const updateSchema = clientIdSchema.extend(clientSettingsSchema.shape);
const importSchema = z.object({ appId: z.enum(APPROVED_APP_IDS) });

export const getOAuthAdminOverviewFn = createServerFn({ method: "GET" })
  .middleware([requireOAuthAdmin])
  .handler(async ({ context }) => {
    const request = getRequest();
    const issuer = resolveOAuthIssuer(request);
    const [clients, encryptionKeyStatus] = await Promise.all([
      listManagedOAuthClients(),
      getOAuthEncryptionKeyStatus(),
    ]);
    const managed = new Set(clients.map((client) => client.appId));
    const legacyClients = APPROVED_APP_IDS.map((appId) => {
      const config = getApprovedAppConfig(appId);
      return {
        appId,
        name: config.name,
        description: config.description,
        clientId: config.serverClientId,
        redirectUris: config.allowedRedirectUris,
        allowedScopes: [...config.allowedScopes],
        hasConfiguredSecret: Boolean(config.serverClientSecret),
        imported: managed.has(appId),
      };
    });
    void context.userId;
    return {
      issuer,
      baseUrl: issuer,
      metadataUrl: issuer ? `${issuer}/api/public/oauth/metadata` : null,
      metadata: issuer ? getOAuthServerMetadata(issuer) : null,
      scopes: getOAuthScopeDescriptions(),
      clients,
      legacyClients,
      encryptionConfigured: encryptionKeyStatus.ready,
      encryptionKeySource: encryptionKeyStatus.source,
      vaultInitializationNeeded:
        !encryptionKeyStatus.ready && encryptionKeyStatus.source === "missing",
    };
  });

export const createOAuthAdminClientFn = createServerFn({ method: "POST" })
  .middleware([requireOAuthAdmin])
  .inputValidator((data) => clientSettingsSchema.parse(data))
  .handler(async ({ data, context }) => createManagedOAuthClient(context.userId, data));

export const updateOAuthAdminClientFn = createServerFn({ method: "POST" })
  .middleware([requireOAuthAdmin])
  .inputValidator((data) => updateSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { id, ...settings } = data;
    return updateManagedOAuthClient(context.userId, id, settings);
  });

export const importLegacyOAuthAdminClientFn = createServerFn({ method: "POST" })
  .middleware([requireOAuthAdmin])
  .inputValidator((data) => importSchema.parse(data))
  .handler(async ({ data, context }) => importLegacyOAuthClient(context.userId, data.appId));

export const revealOAuthAdminClientSecretFn = createServerFn({ method: "POST" })
  .middleware([requireOAuthAdmin])
  .inputValidator((data) => clientIdSchema.parse(data))
  .handler(async ({ data, context }) => revealManagedOAuthClientSecret(context.userId, data.id));

export const rotateOAuthAdminClientSecretFn = createServerFn({ method: "POST" })
  .middleware([requireOAuthAdmin])
  .inputValidator((data) => clientIdSchema.parse(data))
  .handler(async ({ data, context }) => rotateManagedOAuthClientSecret(context.userId, data.id));

export const initializeOAuthEncryptionKeyVaultFn = createServerFn({ method: "POST" })
  .middleware([requireOAuthAdmin])
  .handler(async () => {
    const current = await getOAuthEncryptionKeyStatus();
    if (current.ready)
      return { ready: true as const, created: false as const, source: current.source };
    if (current.source !== "missing") throw new Error("oauth_encryption_key_configuration_invalid");
    const db = await getAdminDb();
    const { data, error } = await db.rpc("initialize_oauth_encryption_key_vault");
    if (error || typeof data !== "boolean")
      throw new Error("oauth_encryption_key_initialization_failed");
    const status = await getOAuthEncryptionKeyStatus(db);
    return { ready: status.ready, created: data, source: status.source };
  });
