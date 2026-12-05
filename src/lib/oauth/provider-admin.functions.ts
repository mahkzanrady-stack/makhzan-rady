import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/admin.functions";
import { resolveOAuthIssuer } from "./metadata.server";
import { getAdminDb } from "./workspace.server";
import {
  createOAuthClientProvider,
  deleteOAuthClientProvider,
  discoverOAuthClientProvider,
  listOAuthClientProvidersAdmin,
  setOAuthClientProviderStatus,
  updateOAuthClientProvider,
} from "./providers.server";
import { startOutboundOAuth } from "./client.server";

const providerFields = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).default(""),
  logoUrl: z.string().max(2048).nullable().optional(),
  issuerUrl: z.string().max(2048).nullable().optional(),
  discoveryUrl: z.string().max(2048).nullable().optional(),
  authorizationUrl: z.string().max(2048).nullable().optional(),
  tokenUrl: z.string().max(2048).nullable().optional(),
  revocationUrl: z.string().max(2048).nullable().optional(),
  clientId: z.string().trim().min(1).max(512),
  clientSecret: z.string().max(2000).optional(),
  scopes: z.array(z.string().trim().min(1).max(160)).min(1).max(100),
  tokenEndpointAuthMethod: z.enum(["client_secret_basic", "client_secret_post", "none"]),
  pkceMethod: z.enum(["S256", "none"]),
});

export const getOAuthClientProvidersAdminFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const request = getRequest();
    const issuerUrl = resolveOAuthIssuer(request);
    return {
      providers: await listOAuthClientProvidersAdmin(),
      issuerUrl,
      callbackUrl: issuerUrl ? `${issuerUrl}/oauth/callback` : null,
    };
  });

export const saveOAuthClientProviderFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data) => providerFields.extend({ id: z.string().uuid().optional() }).parse(data))
  .handler(async ({ data, context }) => {
    const { id, ...fields } = data;
    const { clientSecret, ...publicFields } = fields;
    const normalized = {
      ...publicFields,
      logoUrl: publicFields.logoUrl ?? null,
      issuerUrl: publicFields.issuerUrl ?? null,
      discoveryUrl: publicFields.discoveryUrl ?? null,
      authorizationUrl: publicFields.authorizationUrl ?? null,
      tokenUrl: publicFields.tokenUrl ?? null,
      revocationUrl: publicFields.revocationUrl ?? null,
      ...(clientSecret === undefined ? {} : { clientSecret }),
    };
    const provider = id
      ? await updateOAuthClientProvider(context.userId, { ...normalized, id })
      : await createOAuthClientProvider(context.userId, normalized);
    return { provider };
  });

export const discoverOAuthClientProviderFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => ({ provider: await discoverOAuthClientProvider(data.id) }));

export const startOAuthClientProviderTestFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const request = getRequest();
    const origin = resolveOAuthIssuer(request);
    if (!origin) throw new Error("oauth_issuer_not_configured");
    const db = await getAdminDb();
    const { data: provider, error } = await db
      .from("oauth_client_providers")
      .select("app_id")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    if (!provider) throw new Error("oauth_provider_not_found");
    const result = await startOutboundOAuth({
      userId: context.userId,
      appId: provider.app_id,
      origin,
      testConnection: true,
    });
    if (!result.ok) throw new Error(result.code);
    return { authorizeUrl: result.authorizeUrl };
  });

export const setOAuthClientProviderStatusFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data) =>
    z.object({ id: z.string().uuid(), status: z.enum(["active", "disabled"]) }).parse(data),
  )
  .handler(async ({ data }) => ({
    provider: await setOAuthClientProviderStatus(data.id, data.status),
  }));

export const deleteOAuthClientProviderFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    await deleteOAuthClientProvider(data.id);
    return { deleted: true as const };
  });
