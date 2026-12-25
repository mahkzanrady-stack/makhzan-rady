import { createFileRoute } from "@tanstack/react-router";
import { getModratorWebhookSecret } from "@/lib/integrations/modrator-webhook-secret.server";

export const Route = createFileRoute("/api/public/integrations/modrator/webhook-secret")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          return await getModratorWebhookSecret(request);
        } catch {
          return Response.json(
            { error: "server_error" },
            { status: 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
