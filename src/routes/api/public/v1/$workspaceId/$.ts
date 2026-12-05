import { createFileRoute } from "@tanstack/react-router";

async function handle({
  request,
  params,
}: {
  request: Request;
  params: { workspaceId: string; _splat?: string };
}) {
  const { handlePublicApiRequest } = await import("@/lib/dafter-public-api.server");
  return handlePublicApiRequest(request, params.workspaceId, params._splat);
}

export const Route = createFileRoute("/api/public/v1/$workspaceId/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
    },
  },
});
