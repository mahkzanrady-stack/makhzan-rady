import { createFileRoute } from "@tanstack/react-router";
import { getUserInfo } from "@/lib/oauth/provider.server";

export const Route = createFileRoute("/api/public/oauth/userinfo")({
  server: {
    handlers: {
      GET: async ({ request }) => getUserInfo(request),
      POST: async ({ request }) => getUserInfo(request),
    },
  },
});
