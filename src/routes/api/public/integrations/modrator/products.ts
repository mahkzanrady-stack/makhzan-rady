import { createFileRoute } from "@tanstack/react-router";
import { receiveModratorProduct } from "@/lib/integrations/modrator-products.server";

export const Route = createFileRoute("/api/public/integrations/modrator/products")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          return await receiveModratorProduct(request);
        } catch (error) {
          console.error(
            "[modrator-sync] inbound product failed",
            error instanceof Error ? error.message : "unknown",
          );
          return Response.json(
            { error: "server_error" },
            { status: 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
