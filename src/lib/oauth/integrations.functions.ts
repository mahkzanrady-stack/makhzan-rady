import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getOAuthScopeLabel, type IntegrationSummary } from "./apps";
import { resolveOAuthIssuer } from "./metadata.server";

const appIdSchema = z.object({
  appId: z.string().regex(/^(?:modrator|kassebni|oauthp_[0-9a-f]{32})$/),
});

const callbackSchema = z.object({
  code: z.string().max(512).nullable().optional(),
  state: z.string().max(512).nullable().optional(),
  error: z.string().max(128).nullable().optional(),
});

const authorizeParamsSchema = z.object({
  response_type: z.string().max(64).nullable().optional(),
  client_id: z.string().max(128).nullable().optional(),
  redirect_uri: z.string().max(2048).nullable().optional(),
  scope: z.string().max(512).nullable().optional(),
  state: z.string().max(512).nullable().optional(),
  code_challenge: z.string().max(128).nullable().optional(),
  code_challenge_method: z.string().max(32).nullable().optional(),
});

const consentDecisionSchema = authorizeParamsSchema.extend({
  decision: z.enum(["approve", "deny"]),
});

export const listIntegrationsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ integrations: IntegrationSummary[] }> => {
    const { listWorkspaceIntegrations } = await import("./client.server");
    const integrations = await listWorkspaceIntegrations(context.userId);
    return { integrations };
  });

export const startIntegrationConnectFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => appIdSchema.parse(data))
  .handler(async ({ data, context }) => {
    const request = getRequest();
    const origin = resolveOAuthIssuer(request);
    if (!origin) {
      return {
        ok: false as const,
        code: "oauth_issuer_not_configured",
        message: "عنوان Dafter الرسمي غير مضبوط؛ تعذر إنشاء Callback موثوق.",
      };
    }
    const { startOutboundOAuth } = await import("./client.server");
    const result = await startOutboundOAuth({
      userId: context.userId,
      appId: data.appId,
      origin,
    });
    if (!result.ok) {
      return { ok: false as const, code: result.code, message: result.message };
    }
    return { ok: true as const, authorizeUrl: result.authorizeUrl };
  });

export const completeIntegrationCallbackFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => callbackSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { completeOutboundOAuth } = await import("./client.server");
    return completeOutboundOAuth({
      userId: context.userId,
      code: data.code ?? null,
      state: data.state ?? null,
      error: data.error ?? null,
    });
  });

export const disconnectIntegrationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => appIdSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { disconnectAppIntegration } = await import("./client.server");
    return disconnectAppIntegration({
      userId: context.userId,
      appId: data.appId,
    });
  });

export const inspectOAuthConsentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => authorizeParamsSchema.parse(data))
  .handler(async ({ data }) => {
    const { validateAuthorizationRequest } = await import("./server.server");
    const validated = await validateAuthorizationRequest({
      responseType: data.response_type,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      scope: data.scope,
      state: data.state,
      codeChallenge: data.code_challenge,
      codeChallengeMethod: data.code_challenge_method,
    });
    if (!validated.ok) {
      return {
        ok: false as const,
        error: validated.error,
        errorDescription: validated.errorDescription,
        safeRedirectErrorUrl: validated.safeRedirectErrorUrl,
      };
    }
    return {
      ok: true as const,
      appId: validated.app.appId,
      appName: validated.app.name,
      appDescription: validated.app.description,
      scopes: validated.scopes.map((scope) => ({
        scope,
        label: getOAuthScopeLabel(scope),
      })),
    };
  });

export const decideOAuthConsentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => consentDecisionSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { validateAuthorizationRequest, issueAuthorizationCode } =
      await import("./server.server");
    const validated = await validateAuthorizationRequest({
      responseType: data.response_type,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      scope: data.scope,
      state: data.state,
      codeChallenge: data.code_challenge,
      codeChallengeMethod: data.code_challenge_method,
    });
    if (!validated.ok) {
      return {
        ok: false as const,
        error: validated.error,
        errorDescription: validated.errorDescription,
        safeRedirectErrorUrl: validated.safeRedirectErrorUrl,
      };
    }

    if (data.decision === "deny") {
      const url = new URL(validated.redirectUri);
      url.searchParams.set("error", "access_denied");
      url.searchParams.set("state", validated.state);
      return { ok: true as const, redirectUrl: url.toString() };
    }

    const issued = await issueAuthorizationCode({
      userId: context.userId,
      validated,
    });
    return { ok: true as const, redirectUrl: issued.redirectUrl };
  });
