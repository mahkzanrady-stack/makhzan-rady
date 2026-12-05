import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/integrations/modulator/orders/$workspaceId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const next = new Request(request, { headers: new Headers(request.headers) });
        next.headers.set("x-dafter-workspace", params.workspaceId);
        const { handleModulatorInboundWebhook } = await import("@/lib/modulator-inbound.server");
        return handleModulatorInboundWebhook(next);
      },
    },
  },
});
