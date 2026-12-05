import { createFileRoute } from "@tanstack/react-router";
import { oauthMetadata } from "@/lib/oauth/provider.server";

export const Route = createFileRoute("/api/public/oauth/metadata")({
  server: { handlers: { GET: async ({ request }) => oauthMetadata(request) } },
});
