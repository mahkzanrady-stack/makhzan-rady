import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { dispatchModratorOutbox } from "@/lib/integrations/modrator-dispatcher.server";
import { constantTimeEqual } from "@/lib/oauth/crypto.server";
import { optionalOAuthVaultSecret } from "@/lib/oauth/vault.server";

export const Route = createFileRoute("/api/public/integrations/modrator/dispatch")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const systemKey = request.headers.get("x-system-cron-key")?.trim();
        const configuredSystemKey = await optionalOAuthVaultSecret("SYSTEM_DISPATCH_SECRET");
        const isSystemDispatch =
          Boolean(systemKey && configuredSystemKey) &&
          constantTimeEqual(systemKey!, configuredSystemKey!);

        if (isSystemDispatch) {
          try {
            return Response.json(await dispatchModratorOutbox(undefined, 100));
          } catch (dispatchError) {
            console.error("[modrator-dispatch] system dispatch failed", dispatchError);
            return Response.json({ error: "dispatch_failed" }, { status: 503 });
          }
        }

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
