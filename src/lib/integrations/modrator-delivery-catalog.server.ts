/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { authenticateModratorRequest } from "./modrator-auth.server";

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

export async function getModratorDeliveryCatalog(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const auth = await authenticateModratorRequest(request, "delivery_catalog:read");
  if (auth.error === "invalid_bearer_token") return json({ error: auth.error }, 401);
  if (auth.error === "insufficient_scope") return json({ error: auth.error }, 403);

  const url = new URL(request.url);
  const requestedLimit = Number(url.searchParams.get("limit") ?? 100);
  const requestedOffset = Number(url.searchParams.get("offset") ?? 0);
  if (
    !Number.isInteger(requestedLimit) ||
    requestedLimit < 1 ||
    requestedLimit > 200 ||
    !Number.isInteger(requestedOffset) ||
    requestedOffset < 0
  ) {
    return json({ error: "invalid_pagination" }, 400);
  }

  const db = supabaseAdmin as any;
  const [governorateResult, missingMappingResult] = await Promise.all([
    db
      .from("governorates")
      .select("id,name,is_active,sync_version,updated_at")
      .order("name", { ascending: true }),
    db
      .from("delivery_zones")
      .select("id", { count: "exact", head: true })
      .eq("user_id", auth.userId)
      .is("governorate_id", null),
  ]);
  if (governorateResult.error || missingMappingResult.error) {
    console.error("[modrator-delivery-catalog] catalog query failed");
    return json({ error: "catalog_unavailable" }, 503);
  }

  const governorates = (governorateResult.data ?? []).map((row: any) => ({
    governorate_id: row.id,
    name: row.name,
    is_active: row.is_active,
    version: row.sync_version,
    updated_at: row.updated_at,
  }));
  const unassignedCount = Number(missingMappingResult.count ?? 0);
  if (unassignedCount > 0) {
    return json(
      {
        error: "governorate_mapping_incomplete",
        unassigned_delivery_zone_count: unassignedCount,
        governorates,
      },
      409,
    );
  }

  const {
    data: rows,
    error,
    count,
  } = await db
    .from("delivery_zones")
    .select(
      "id,name,governorate_id,is_active,sync_version,updated_at,governorate:governorates!delivery_zones_governorate_id_fkey(id,name,is_active,sync_version,updated_at)",
      { count: "exact" },
    )
    .eq("user_id", auth.userId)
    .order("id", { ascending: true })
    .range(requestedOffset, requestedOffset + requestedLimit - 1);
  if (error) {
    console.error("[modrator-delivery-catalog] delivery-zone query failed");
    return json({ error: "catalog_unavailable" }, 503);
  }

  const deliveryZones = (rows ?? []).map((row: any) => ({
    delivery_zone_id: row.id,
    name: row.name,
    governorate_id: row.governorate_id,
    governorate: row.governorate
      ? {
          governorate_id: row.governorate.id,
          name: row.governorate.name,
          is_active: row.governorate.is_active,
          version: row.governorate.sync_version,
          updated_at: row.governorate.updated_at,
        }
      : null,
    is_active: row.is_active,
    version: row.sync_version,
    updated_at: row.updated_at,
  }));
  const total = Number(count ?? 0);
  const nextOffset =
    requestedOffset + deliveryZones.length < total ? requestedOffset + deliveryZones.length : null;

  return json({
    schema_version: 1,
    source: "dafter",
    complete: nextOffset === null,
    governorates,
    delivery_zones: deliveryZones,
    total_delivery_zones: total,
    offset: requestedOffset,
    limit: requestedLimit,
    next_offset: nextOffset,
  });
}
