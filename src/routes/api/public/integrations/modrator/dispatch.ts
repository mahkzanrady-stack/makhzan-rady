import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { dispatchModratorOutbox } from "@/lib/integrations/modrator-dispatcher.server";

export const Route = createFileRoute("/api/public/integrations/modrator/dispatch")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const header = request.headers.get("authorization") ?? "";
        if (!header.startsWith("Bearer "))
          return Response.json({ error: "unauthorized" }, { status: 401 });
        const { data, error } = await supabaseAdmin.auth.getUser(header.slice(7).trim());
        if (error || !data.user) return Response.json({ error: "unauthorized" }, { status: 401 });
        try {
          return Response.json(await dispatchModratorOutbox(data.user.id));
        } catch (dispatchError) {
          console.error("[modrator-dispatch] failed", dispatchError);
          return Response.json({ error: "dispatch_failed" }, { status: 503 });
        }
      },
    },
  },
});
