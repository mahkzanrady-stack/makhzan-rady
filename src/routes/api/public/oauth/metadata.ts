import { createFileRoute } from "@tanstack/react-router";
import { getOAuthServerMetadata, resolveOAuthIssuer } from "@/lib/oauth/metadata.server";

export const Route = createFileRoute("/api/public/oauth/metadata")({
  server: {
    handlers: {
      OPTIONS: async () => {
        const { oauthCorsPreflight } = await import("@/lib/oauth/http.server");
        return oauthCorsPreflight();
      },
      GET: async ({ request }) => {
        const { oauthJson } = await import("@/lib/oauth/http.server");
        const issuer = resolveOAuthIssuer(request);
        if (!issuer) {
          return oauthJson(
            {
              error: "server_configuration_error",
              error_description:
                "OAuth issuer is not configured. Set OAUTH_ISSUER_URL or use a supported hosting platform URL.",
            },
            503,
          );
        }
        return oauthJson(getOAuthServerMetadata(issuer));
      },
    },
  },
});
