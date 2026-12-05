import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/oauth/introspect")({
  server: {
    handlers: {
      OPTIONS: async () => {
        const { oauthCorsPreflight } = await import("@/lib/oauth/http.server");
        return oauthCorsPreflight();
      },
      POST: async ({ request }) => {
        const { oauthJson, parseOAuthPostParams } = await import("@/lib/oauth/http.server");
        const { introspectServerToken } = await import("@/lib/oauth/server.server");

        const parsed = await parseOAuthPostParams(request);
        if (!parsed.ok) {
          return oauthJson(
            { error: "invalid_request", error_description: "Malformed request body." },
            400,
          );
        }

        const token = parsed.params["token"] ?? "";
        if (!parsed.clientId || !token) {
          return oauthJson(
            { error: "invalid_request", error_description: "Missing client_id or token." },
            400,
          );
        }

        const result = await introspectServerToken({
          clientId: parsed.clientId,
          clientSecret: parsed.clientSecret,
          token,
        });
        if (!result.ok) {
          return oauthJson({ error: result.error }, result.status);
        }
        return oauthJson(result.body, 200);
      },
    },
  },
});