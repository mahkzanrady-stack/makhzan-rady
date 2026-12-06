import { createFileRoute } from "@tanstack/react-router";
import { receiveModratorOrder } from "@/lib/integrations/modrator-orders.server";

export const Route = createFileRoute("/api/public/integrations/modrator/orders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          return await receiveModratorOrder(request);
        } catch (error) {
          console.error(
            "[modrator-sync] inbound order failed",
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
