import { createFileRoute } from "@tanstack/react-router";
import { authenticateIntegrationRequest } from "@/lib/integrations/integration-auth.server";
import { jsonResponse, parsePagination } from "@/lib/integrations/integration-common.server";
import { listV1DeliveryCatalog } from "@/lib/integrations/v1-delivery-catalog.server";

export const Route = createFileRoute("/api/public/integrations/v1/delivery-catalog")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await authenticateIntegrationRequest(request, "delivery_catalog:read");
        if (auth.error) {
          return jsonResponse({ error: auth.error }, auth.status);
        }

        const url = new URL(request.url);
        const { limit, offset } = parsePagination(url);
        try {
          const catalog = await listV1DeliveryCatalog({
            userId: auth.userId,
            limit,
            offset,
          });
          return jsonResponse({ ...catalog, limit, offset });
        } catch {
          return jsonResponse({ error: "delivery_catalog_failed" }, 500);
        }
      },
    },
  },
});
