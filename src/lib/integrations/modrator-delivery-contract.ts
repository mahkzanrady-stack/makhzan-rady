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
    const zone = entity as Record<string, unknown>;
    const governorate = zone["governorate"];
    const governorateVersion =
      governorate && typeof governorate === "object"
        ? (governorate as Record<string, unknown>)["version"]
        : null;
    const nestedGovernorateId =
      governorate && typeof governorate === "object"
        ? (governorate as Record<string, unknown>)["governorate_id"]
        : null;
    if (
      typeof zone["governorate_id"] !== "string" ||
      zone["governorate_id"] !== nestedGovernorateId
    ) {
      throw new Error("catalog_governorate_id_mismatch");
    }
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

export function classifyCatalogFailure(error: unknown): "retry" | "permanent" {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "no_active_modrator_installation") return "permanent";
  const statuses = Array.from(message.matchAll(/modrator_http_(\d{3})(?:_|$)/g), (match) =>
    Number(match[1]),
  );
  if (!statuses.length) return "retry";
  if (
    statuses.some((status) => status === 408 || status === 425 || status === 429 || status >= 500)
  )
    return "retry";
  if (statuses.every((status) => status >= 400 && status < 500)) return "permanent";
  // A 2xx response without a valid ACK is a contract/data problem, not a transient transport error.
  return "permanent";
}

export function catalogRetryDelayMs(attempt: number) {
  if (!Number.isInteger(attempt) || attempt < 1) throw new Error("invalid_attempt_number");
  if (attempt === 1) return 60_000;
  if (attempt === 2) return 5 * 60_000;
  return 15 * 60_000;
}

export const MAX_CATALOG_DELIVERY_ATTEMPTS = 10;
export const CATALOG_MANUAL_REQUEUE_AT = "9999-12-31T23:59:59.999Z";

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
