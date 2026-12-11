import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { dispatchModratorOutbox } from "@/lib/integrations/modrator-dispatcher.server";
import { isAuthorizedSystemRequest } from "@/lib/oauth/system-auth.server";

async function handleDispatch(request: Request): Promise<Response> {
  if (await isAuthorizedSystemRequest(request)) {
    try {
      return Response.json(await dispatchModratorOutbox(undefined, 100), {
        headers: { "cache-control": "no-store" },
      });
    } catch (dispatchError) {
      console.error("[modrator-dispatch] system dispatch failed", dispatchError);
      return Response.json({ error: "dispatch_failed" }, { status: 503 });
    }
  }

  if (request.method !== "POST") {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer "))
    return Response.json({ error: "unauthorized" }, { status: 401 });
  const { data, error } = await supabaseAdmin.auth.getUser(header.slice(7).trim());
  if (error || !data.user) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json(await dispatchModratorOutbox(data.user.id), {
      headers: { "cache-control": "no-store" },
    });
  } catch (dispatchError) {
    console.error("[modrator-dispatch] failed", dispatchError);
    return Response.json({ error: "dispatch_failed" }, { status: 503 });
  }
}

export const Route = createFileRoute("/api/public/integrations/modrator/dispatch")({
  server: {
    handlers: {
      GET: async ({ request }) => handleDispatch(request),
      POST: async ({ request }) => handleDispatch(request),
    },
  },
});
