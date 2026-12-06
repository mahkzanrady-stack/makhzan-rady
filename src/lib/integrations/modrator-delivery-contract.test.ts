import { describe, expect, it } from "vitest";
import {
  buildCatalogEnvelope,
  catalogIdempotencyKey,
  hmacSha256Hex,
  isCatalogAckAccepted,
} from "./modrator-delivery-contract";

const govId = "11111111-1111-4111-8111-111111111111";
const zoneId = "22222222-2222-4222-8222-222222222222";
const installationId = "44444444-4444-4444-8444-444444444444";

describe("Modrator delivery catalog contract", () => {
  it("builds a governorate envelope with stable Dafter UUIDs and exact idempotency fields", () => {
    const idem = catalogIdempotencyKey({ kind: "governorate", id: govId, version: 1 });
    const event = buildCatalogEnvelope({
      payload: {
        governorate: { governorate_id: govId, name: "القاهرة", is_active: true, version: 1 },
      },
      eventType: "governorate.upsert",
      eventId: "55555555-5555-4555-8555-555555555555",
      idempotencyKey: idem,
      installationId,
    });
    expect(event).toMatchObject({
      event_type: "governorate.upsert",
      installation_id: installationId,
      idempotency_key: idem,
    });
    expect((event["governorate"] as Record<string, unknown>)["governorate_id"]).toBe(govId);
  });

  it("includes the full governorate snapshot in a zone event and differentiates versions", () => {
    const idem = catalogIdempotencyKey({
      kind: "delivery-zone",
      id: zoneId,
      version: 2,
      governorateVersion: 3,
    });
    const event = buildCatalogEnvelope({
      payload: {
        delivery_zone: {
          delivery_zone_id: zoneId,
          version: 2,
          governorate: { governorate_id: govId, name: "القاهرة", version: 3 },
        },
      },
      eventType: "delivery_zone.upsert",
      eventId: "66666666-6666-4666-8666-666666666666",
      idempotencyKey: idem,
      installationId,
    });
    const zone = event["delivery_zone"] as Record<string, unknown>;
    const governorate = zone["governorate"] as Record<string, unknown>;
    expect(governorate["governorate_id"]).toBe(govId);
    expect(idem).toBe(`modrator:delivery-zone:${zoneId}:z2:g3`);
    expect(
      catalogIdempotencyKey({
        kind: "delivery-zone",
        id: zoneId,
        version: 3,
        governorateVersion: 3,
      }),
    ).not.toBe(idem);
  });

  it("rejects unsafe, zero, and out-of-int32 versions instead of rounding", () => {
    expect(() =>
      buildCatalogEnvelope({
        payload: { governorate: { version: 2_147_483_648 } },
        eventType: "governorate.upsert",
        eventId: "e",
        idempotencyKey: "k",
        installationId,
      }),
    ).toThrow("catalog_version_out_of_integer_range");
    expect(() => catalogIdempotencyKey({ kind: "governorate", id: govId, version: 0 })).toThrow();
    expect(
      catalogIdempotencyKey({ kind: "governorate", id: govId, version: 2_147_483_647 }),
    ).toContain(":2147483647");
  });

  it("accepts explicit acknowledgements and only the documented stale-version 409", () => {
    expect(isCatalogAckAccepted(200, { accepted: true })).toBe(true);
    expect(isCatalogAckAccepted(200, { accepted: true, duplicate: true })).toBe(true);
    expect(isCatalogAckAccepted(409, { accepted: true, reason: "stale_version" })).toBe(true);
    expect(isCatalogAckAccepted(409, { accepted: true, reason: "installation_not_found" })).toBe(
      false,
    );
    expect(isCatalogAckAccepted(409, { accepted: false, reason: "stale_version" })).toBe(false);
    expect(isCatalogAckAccepted(500, { accepted: true })).toBe(false);
    expect(isCatalogAckAccepted(204, null)).toBe(false);
  });

  it("signs the exact UTF-8 body bytes; changing whitespace changes the HMAC", async () => {
    const secret = "test-secret";
    const raw = '{"installation_id":"' + installationId + '","name":"القاهرة"}';
    expect(await hmacSha256Hex(secret, raw)).toBe(await hmacSha256Hex(secret, raw));
    expect(await hmacSha256Hex(secret, raw)).not.toBe(await hmacSha256Hex(secret, raw + " "));
  });
});
