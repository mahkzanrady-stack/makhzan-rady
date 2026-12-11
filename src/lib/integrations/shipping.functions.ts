import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
export const setOrderShippingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ orderId: z.string().uuid(), amount: z.number().finite().nonnegative() }).parse(input))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("dafter_set_order_shipping", { p_order_id: data.orderId, p_amount: data.amount, p_user_id: context.userId });
    if (error) throw new Error("order_shipping_not_saved");
    return { saved: true };
  });
