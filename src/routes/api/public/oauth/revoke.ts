import { createFileRoute } from "@tanstack/react-router";
import { revokeToken } from "@/lib/oauth/provider.server";

export const Route = createFileRoute("/api/public/oauth/revoke")({
  server: { handlers: { POST: async ({ request }) => revokeToken(request) } },
});
