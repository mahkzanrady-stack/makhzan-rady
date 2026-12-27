import { createFileRoute } from "@tanstack/react-router";
import { authenticateIntegrationRequest } from "@/lib/integrations/integration-auth.server";
import { jsonResponse, parsePagination } from "@/lib/integrations/integration-common.server";
import { listV1Orders } from "@/lib/integrations/v1-orders.server";

export const Route = createFileRoute("/api/public/integrations/v1/orders")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await authenticateIntegrationRequest(request, "orders:read");
        if (auth.error) {
          return jsonResponse({ error: auth.error }, auth.status);
        }

        const url = new URL(request.url);
        const { limit, offset } = parsePagination(url, { limit: 50, maxLimit: 200 });
        try {
          const result = await listV1Orders({
            userId: auth.userId,
            updatedSince: url.searchParams.get("updated_since"),
            status: url.searchParams.get("status"),
            limit,
            offset,
          });
          return jsonResponse({ ...result, limit, offset });
        } catch {
          return jsonResponse({ error: "orders_list_failed" }, 500);
        }
      },
    },
  },
});
