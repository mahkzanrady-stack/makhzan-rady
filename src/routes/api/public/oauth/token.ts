import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/oauth/token")({
  server: {
    handlers: {
      OPTIONS: async () => {
        const { oauthCorsPreflight } = await import("@/lib/oauth/http.server");
        return oauthCorsPreflight();
      },
      POST: async ({ request }) => {
        const { oauthJson, parseOAuthPostParams } = await import("@/lib/oauth/http.server");
        const { exchangeAuthorizationCode, refreshServerToken } = await import(
          "@/lib/oauth/server.server"
        );

        const parsed = await parseOAuthPostParams(request);
        if (!parsed.ok) {
          return oauthJson(
            { error: "invalid_request", error_description: "Malformed request body." },
            400,
          );
        }

        const grantType = parsed.params["grant_type"] ?? "";
        if (grantType === "authorization_code") {
          const code = parsed.params["code"] ?? "";
          const redirectUri = parsed.params["redirect_uri"] ?? "";
          const codeVerifier = parsed.params["code_verifier"] ?? "";
          if (!parsed.clientId || !code || !redirectUri || !codeVerifier) {
            return oauthJson(
              {
                error: "invalid_request",
                error_description: "Missing required authorization_code parameters.",
              },
              400,
            );
          }
          const result = await exchangeAuthorizationCode({
            clientId: parsed.clientId,
            clientSecret: parsed.clientSecret,
            code,
            redirectUri,
            codeVerifier,
          });
          if (!result.ok) {
            return oauthJson(
              { error: result.error, error_description: result.error_description },
              result.status,
            );
          }
          return oauthJson(result.body, 200);
        }

        if (grantType === "refresh_token") {
          const refreshToken = parsed.params["refresh_token"] ?? "";
          if (!parsed.clientId || !refreshToken) {
            return oauthJson(
              {
                error: "invalid_request",
                error_description: "Missing required refresh_token parameters.",
              },
              400,
            );
          }
          const result = await refreshServerToken({
            clientId: parsed.clientId,
            clientSecret: parsed.clientSecret,
            refreshToken,
          });
          if (!result.ok) {
            return oauthJson(
              { error: result.error, error_description: result.error_description },
              result.status,
            );
          }
          return oauthJson(result.body, 200);
        }

        return oauthJson(
          { error: "unsupported_grant_type", error_description: "Grant type is not supported." },
          400,
        );
      },
    },
  },
});