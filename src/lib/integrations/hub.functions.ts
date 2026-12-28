import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/admin.functions";

const appSlugSchema = z.object({
  appSlug: z.string().trim().min(1).max(64),
});

export const getIntegrationHubStatusesFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { getHubAppStatuses } = await import("./hub.server");
    return getHubAppStatuses();
  });

export const getIntegrationHubSettingsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input) => appSlugSchema.parse(input))
  .handler(async ({ data }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    const requestOrigin = request ? new URL(request.url).origin : "";
    const { getHubAppSettings } = await import("./hub.server");
    return getHubAppSettings(data.appSlug, requestOrigin);
  });

export const generateIntegrationHubSecretFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        appSlug: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(128),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { generateHubSecret } = await import("./hub.server");
    return generateHubSecret(data.appSlug, data.name);
  });

export const saveIntegrationHubExternalSecretsFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        appSlug: z.string().trim().min(1).max(64),
        values: z.record(z.string(), z.string().max(4096)),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { saveHubExternalSecrets } = await import("./hub.server");
    return saveHubExternalSecrets(data.appSlug, data.values);
  });

export const getIntegrationHubOperationsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        appSlug: z.string().trim().min(1).max(64),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { getHubOperationsLog } = await import("./hub.server");
    return getHubOperationsLog(data.appSlug, data.limit ?? 50);
  });

export const deleteIntegrationHubExternalSecretFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        appSlug: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(128),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { deleteHubExternalSecret } = await import("./hub.server");
    await deleteHubExternalSecret(data.appSlug, data.name);
    return { deleted: data.name };
  });

export const listIntegrationHubOAuthClientsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input) => appSlugSchema.parse(input))
  .handler(async ({ data }) => {
    const { listHubOAuthClients } = await import("./hub.server");
    return listHubOAuthClients(data.appSlug);
  });

export const createIntegrationHubOAuthClientFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        appSlug: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(100),
        redirectUri: z.string().trim().url().max(2048),
        allowedScopes: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { createHubOAuthClient } = await import("./hub.server");
    return createHubOAuthClient({
      appSlug: data.appSlug,
      name: data.name,
      redirectUri: data.redirectUri,
      ...(data.allowedScopes && data.allowedScopes.length > 0
        ? { allowedScopes: data.allowedScopes }
        : {}),
    });
  });

export const setIntegrationHubOAuthClientActiveFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        clientId: z.string().trim().min(1).max(200),
        isActive: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { setHubOAuthClientActive } = await import("./hub.server");
    return setHubOAuthClientActive(data);
  });
