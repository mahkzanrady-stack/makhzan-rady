import { createMiddleware } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const requireAdmin = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ context, next }) => {
    const result = await context.supabase.rpc("is_admin");
    if (result.error || result.data !== true) {
      throw new Response("Forbidden", { status: 403, statusText: "Admin access required" });
    }
    return next();
  });
