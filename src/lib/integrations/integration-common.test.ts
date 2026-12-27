import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: vi.fn(), rpc: vi.fn() },
}));

import {
  MAX_INTEGRATION_BODY_BYTES,
  canonicalJson,
  parsePagination,
  payloadHash,
  resolveEventKey,
} from "./integration-common.server";

describe("integration-common: payload hashing & idempotency keys", () => {
  it("produces identical hashes for the same payload regardless of key order", async () => {
    const a = await payloadHash({ b: 2, a: 1 });
    const b = await payloadHash({ a: 1, b: 2 });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("produces different hashes when the payload differs", async () => {
    const a = await payloadHash({ amount: 100 });
    const b = await payloadHash({ amount: 101 });
    expect(a).not.toBe(b);
  });

  it("canonicalizes nested objects deterministically", () => {
    expect(canonicalJson({ z: { b: 1, a: 2 }, a: [3, 2] })).toBe(
      canonicalJson({ a: [3, 2], z: { a: 2, b: 1 } }),
    );
  });

  it("resolves event key from header first, then body fields", () => {
    const req = new Request("https://example.test/x", {
      headers: { "idempotency-key": "hdr-key" },
    });
    expect(resolveEventKey(req, { idempotency_key: "body-key" })).toBe("hdr-key");
    const req2 = new Request("https://example.test/x");
    expect(resolveEventKey(req2, { idempotency_key: "body-key" })).toBe("body-key");
    expect(resolveEventKey(req2, { event_key: "evt-key" })).toBe("evt-key");
    expect(resolveEventKey(req2, {})).toBeNull();
  });
});

describe("integration-common: limits & pagination", () => {
  it("enforces the 1_000_000 byte body limit constant", () => {
    expect(MAX_INTEGRATION_BODY_BYTES).toBe(1_000_000);
  });

  it("clamps orders pagination limit to 1..200", () => {
    const url = new URL("https://example.test/?limit=9999&offset=-5");
    const { limit, offset } = parsePagination(url, { limit: 50, maxLimit: 200 });
    expect(limit).toBe(200);
    expect(offset).toBe(0);
  });

  it("defaults pagination when params are missing", () => {
    const url = new URL("https://example.test/");
    const { limit, offset } = parsePagination(url, { limit: 50, maxLimit: 200 });
    expect(limit).toBe(50);
    expect(offset).toBe(0);
  });
});
