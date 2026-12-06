export type CatalogAck = { accepted?: unknown; reason?: unknown; duplicate?: unknown };

export function buildCatalogEnvelope(input: {
  payload: Record<string, unknown>;
  eventType: "governorate.upsert" | "delivery_zone.upsert";
  eventId: string;
  idempotencyKey: string;
  installationId: string;
}): Record<string, unknown> {
  const entityKey = input.eventType === "governorate.upsert" ? "governorate" : "delivery_zone";
  const entity = input.payload[entityKey];
  const version =
    entity && typeof entity === "object" ? (entity as Record<string, unknown>)["version"] : null;
  if (!Number.isSafeInteger(version) || Number(version) < 1 || Number(version) > 2_147_483_647) {
    throw new Error("catalog_version_out_of_integer_range");
  }
  if (input.eventType === "delivery_zone.upsert") {
    const governorate = (entity as Record<string, unknown>)["governorate"];
    const governorateVersion =
      governorate && typeof governorate === "object"
        ? (governorate as Record<string, unknown>)["version"]
        : null;
    if (
      !Number.isSafeInteger(governorateVersion) ||
      Number(governorateVersion) < 1 ||
      Number(governorateVersion) > 2_147_483_647
    ) {
      throw new Error("catalog_governorate_version_out_of_integer_range");
    }
  }
  return {
    ...input.payload,
    event_type: input.eventType,
    installation_id: input.installationId,
    event_id: input.eventId,
    idempotency_key: input.idempotencyKey,
  };
}

export async function hmacSha256Hex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function isCatalogAckAccepted(status: number, ack: CatalogAck | null) {
  if (status === 409) return ack?.accepted === true && ack.reason === "stale_version";
  return status >= 200 && status < 300 && ack?.accepted === true;
}

export function catalogIdempotencyKey(input: {
  kind: "governorate" | "delivery-zone";
  id: string;
  version: number;
  governorateVersion?: number;
}) {
  if (!Number.isSafeInteger(input.version) || input.version < 1 || input.version > 2_147_483_647)
    throw new Error("catalog_version_out_of_integer_range");
  if (input.kind === "governorate") return `modrator:governorate:${input.id}:${input.version}`;
  const governorateVersion = input.governorateVersion;
  if (
    !Number.isSafeInteger(governorateVersion) ||
    !governorateVersion ||
    governorateVersion < 1 ||
    governorateVersion > 2_147_483_647
  )
    throw new Error("catalog_governorate_version_out_of_integer_range");
  return `modrator:delivery-zone:${input.id}:z${input.version}:g${governorateVersion}`;
}
