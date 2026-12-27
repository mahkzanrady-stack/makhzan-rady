import { createFileRoute } from "@tanstack/react-router";
import { authenticateIntegrationRequest } from "@/lib/integrations/integration-auth.server";
import { jsonResponse, parsePagination } from "@/lib/integrations/integration-common.server";
import { listV1Inventory } from "@/lib/integrations/v1-inventory.server";

export const Route = createFileRoute("/api/public/integrations/v1/inventory")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await authenticateIntegrationRequest(request, "inventory:read");
        if (auth.error) {
          return jsonResponse({ error: auth.error }, auth.status);
        }

        const url = new URL(request.url);
        const { limit, offset } = parsePagination(url);
        try {
          const result = await listV1Inventory({
            userId: auth.userId,
            appSlug: auth.appSlug,
            installationId: auth.installationId,
            environment: auth.environment,
            traderExternalId: url.searchParams.get("trader_external_id"),
            modratorProductId: url.searchParams.get("modrator_product_id"),
            locationCode: url.searchParams.get("location_code"),
            limit,
            offset,
          });
          return jsonResponse({ ...result, limit, offset });
        } catch {
          return jsonResponse({ error: "inventory_list_failed" }, 500);
        }
      },
    },
  },
});
