/**
 * v1 delivery catalog: governorates + delivery zones owned by Dafter,
 * scoped by user_id, with sync_version pagination (mirrors
 * `modrator-delivery-catalog.server.ts` semantics).
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function listV1DeliveryCatalog(input: {
  userId: string;
  limit: number;
  offset: number;
}): Promise<{
  governorates: Array<{
    id: string;
    name: string;
    is_active: boolean;
    sync_version: number;
    updated_at: string;
  }>;
  delivery_zones: Array<{
    id: string;
    name: string;
    governorate_id: string | null;
    is_active: boolean;
    sync_version: number;
    updated_at: string;
  }>;
}> {
  const { data: governoratesData, error: govError } = await supabaseAdmin
    .from("governorates")
    .select("id, name, is_active, sync_version, updated_at")
    .eq("is_active", true)
    .order("name", { ascending: true })
    .range(input.offset, input.offset + input.limit - 1);
  if (govError) throw new Error("v1_delivery_catalog_governorates_failed");

  const { data: zonesData, error: zonesError } = await supabaseAdmin
    .from("delivery_zones")
    .select("id, name, governorate_id, is_active, sync_version, updated_at")
    .eq("user_id", input.userId)
    .eq("is_active", true)
    .order("name", { ascending: true })
    .range(input.offset, input.offset + input.limit - 1);
  if (zonesError) throw new Error("v1_delivery_catalog_zones_failed");

  return {
    governorates: (governoratesData ?? []) as never,
    delivery_zones: (zonesData ?? []) as never,
  };
}
