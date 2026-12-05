import { createFileRoute } from "@tanstack/react-router";
import { issueToken } from "@/lib/oauth/provider.server";

export const Route = createFileRoute("/api/public/oauth/token")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          return await issueToken(request);
        } catch (error) {
          console.error(
            "[oauth] token endpoint failed",
            error instanceof Error ? error.message : "unknown",
          );
          return new Response(JSON.stringify({ error: "server_error" }), {
            status: 500,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
            },
          });
        }
      },
    },
  },
});
