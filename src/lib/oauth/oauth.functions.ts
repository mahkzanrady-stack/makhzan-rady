import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin/admin.functions";

const authorizationSchema = z.object({
  client_id: z.string().min(8).max(200),
  redirect_uri: z.string().min(1).max(2048),
  response_type: z.literal("code"),
  scope: z.string().max(500).optional(),
  installation_id: z.string().uuid().optional(),
  environment: z.enum(["live", "trial"]).optional(),
  state: z.string().regex(/^[A-Za-z0-9._~-]{32,200}$/),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
});

function mapAuthorizationInput(data: z.infer<typeof authorizationSchema>) {
  return {
    clientId: data.client_id,
    redirectUri: data.redirect_uri,
    responseType: data.response_type,
    scope: data.scope,
    installationId: data.installation_id,
    environment: data.environment,
    state: data.state,
    codeChallenge: data.code_challenge,
    codeChallengeMethod: data.code_challenge_method,
  };
}

export const getOAuthAuthorizationInfoFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => authorizationSchema.parse(input))
  .handler(async ({ data }) => {
    const { getAuthorizationDetails } = await import("./provider.server");
    return getAuthorizationDetails(mapAuthorizationInput(data));
  });

export const approveOAuthAuthorizationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => authorizationSchema.parse(input))
  .handler(async ({ context, data }) => {
    const { createAuthorizationCode } = await import("./provider.server");
    return createAuthorizationCode({ userId: context.userId, ...mapAuthorizationInput(data) });
  });

export const denyOAuthAuthorizationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => authorizationSchema.parse(input))
  .handler(async ({ data }) => {
    const { denyAuthorization } = await import("./provider.server");
    return denyAuthorization(mapAuthorizationInput(data));
  });

export const getMyModratorConnectionFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { readMyModratorConnection } = await import("./modrator-client.server");
    return readMyModratorConnection(context.userId);
  });

export const beginModratorConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    if (!request) throw new Error("dafter_request_not_available");
    const { beginModratorConnection } = await import("./modrator-client.server");
    return beginModratorConnection(context.userId, request);
  });

export const completeModratorConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({ code: z.string().min(1).max(2048), state: z.string().min(40).max(200) })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    if (!request) throw new Error("dafter_request_not_available");
    const { completeModratorConnection } = await import("./modrator-client.server");
    return completeModratorConnection(context.userId, data.code, data.state, request);
  });

export const refreshModratorConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { refreshModratorConnection } = await import("./modrator-client.server");
    return refreshModratorConnection(context.userId);
  });

export const disconnectModratorConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { disconnectModratorConnection } = await import("./modrator-client.server");
    return disconnectModratorConnection(context.userId);
  });

const externalProviderSchema = z.enum(["modrator", "kassebni"]);

export type ExternalOAuthProvider = z.infer<typeof externalProviderSchema>;

export const getMyExternalConnectionFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ provider: externalProviderSchema }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { readMyExternalConnection } = await import("./external-client.server");
    return readMyExternalConnection(data.provider, context.userId);
  });

export const beginExternalConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ provider: externalProviderSchema }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    if (!request) throw new Error("dafter_request_not_available");
    const { beginExternalConnection } = await import("./external-client.server");
    return beginExternalConnection(data.provider, context.userId, request);
  });

export const completeExternalConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        provider: externalProviderSchema,
        code: z.string().min(1).max(2048),
        state: z.string().min(40).max(200),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    if (!request) throw new Error("dafter_request_not_available");
    const { completeExternalConnectionByState } = await import("./external-client.server");
    return completeExternalConnectionByState(
      data.provider,
      context.userId,
      data.code,
      data.state,
      request,
    );
  });

export const resolveExternalProviderByStateFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ state: z.string().min(40).max(200) }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { resolveExternalProviderByState } = await import("./external-client.server");
    return resolveExternalProviderByState(context.userId, data.state);
  });

export const refreshExternalConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ provider: externalProviderSchema }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { refreshExternalConnection } = await import("./external-client.server");
    return refreshExternalConnection(data.provider, context.userId);
  });

export const disconnectExternalConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ provider: externalProviderSchema }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { disconnectExternalConnection } = await import("./external-client.server");
    return disconnectExternalConnection(data.provider, context.userId);
  });

const createModratorOAuthClientSchema = z.object({
  name: z.string().trim().min(1).max(100),
  redirectUri: z.string().trim().url().max(2048),
});

export const createModratorOAuthClientFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) => createModratorOAuthClientSchema.parse(input))
  .handler(async ({ data }) => {
    const { createModratorProviderClient } = await import("./client-registration.server");
    return createModratorProviderClient(data);
  });

export const rotateOAuthEncryptionKeysFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { rotateStoredOAuthEncryptionKeys } = await import("./key-rotation.server");
    return rotateStoredOAuthEncryptionKeys();
  });
