import { createFileRoute } from "@tanstack/react-router";
import { getModratorDeliveryCatalog } from "@/lib/integrations/modrator-delivery-catalog.server";

export const Route = createFileRoute("/api/public/integrations/modrator/delivery-catalog")({
  server: {
    handlers: {
      GET: async ({ request }) => getModratorDeliveryCatalog(request),
    },
  },
});
