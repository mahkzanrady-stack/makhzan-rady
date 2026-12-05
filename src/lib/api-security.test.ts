import assert from "node:assert/strict";
import test from "node:test";
import {
  constantTimeStringEqual,
  decodeCursor,
  encodeCursor,
  generateApiKey,
  hasApiScope,
  maskSensitiveData,
  normalizeApiScopes,
  readBodyBytesLimited,
  RequestBodyTooLargeError,
  sha256Hex,
  signWebhook,
} from "./api-security.ts";

test("scope normalization accepts known scopes and rejects unknown values", () => {
  assert.deepEqual(normalizeApiScopes(["orders.read", "customers.read", "orders.read"]), [
    "customers.read",
    "orders.read",
  ]);
  assert.throws(() => normalizeApiScopes(["orders.read", "admin.all"]), /unknown_scope/);
  assert.equal(hasApiScope(["orders.read"], "orders.read"), true);
  assert.equal(hasApiScope(["orders.read", "unknown.scope"], "orders.read"), false);
});

test("API keys have high entropy, environment prefix, and one-way SHA-256 hashes", async () => {
  const first = await generateApiKey("live");
  const second = await generateApiKey("live");
  assert.match(first, /^dft_live_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
  assert.equal((await sha256Hex(first)).length, 64);
  assert.notEqual(await sha256Hex(first), first);
});

test("constant-time equality handles equal and unequal strings", () => {
  assert.equal(constantTimeStringEqual("012345", "012345"), true);
  assert.equal(constantTimeStringEqual("012345", "012346"), false);
  assert.equal(constantTimeStringEqual("short", "longer"), false);
});

test("HMAC signs the exact timestamp and raw body", async () => {
  const signature = await signWebhook("secret-example", 1735689600, '{"id":"evt_1"}');
  assert.match(signature, /^sha256=[0-9a-f]{64}$/);
  assert.equal(signature, await signWebhook("secret-example", 1735689600, '{"id":"evt_1"}'));
  assert.notEqual(signature, await signWebhook("secret-example", 1735689601, '{"id":"evt_1"}'));
  assert.notEqual(signature, await signWebhook("secret-example", 1735689600, '{"id":"evt_2"}'));
  assert.notEqual(signature, await signWebhook("other-secret", 1735689600, '{"id":"evt_1"}'));
});

test("cursor is opaque, round-trips, and rejects tampered input", () => {
  const value = {
    id: "bbd8c8af-58e2-43ab-9f53-1c2d29ffac48",
    created_at: "2026-12-01T00:00:00.000Z",
  };
  const encoded = encodeCursor(value);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeCursor(encoded), value);
  assert.throws(() => decodeCursor("not a cursor"), /invalid_cursor/);
  assert.equal(decodeCursor(null), null);
});

test("log masking redacts credentials and private contact fields", () => {
  assert.deepEqual(
    maskSensitiveData({
      authorization: "Bearer secret",
      api_key: "secret",
      phone: "+201000000000",
      address: "Street 1",
      status: "delivered",
    }),
    {
      authorization: "[REDACTED]",
      api_key: "[REDACTED]",
      phone: "[MASKED]",
      address: "[MASKED]",
      status: "delivered",
    },
  );
});

test("request body byte limits apply to streamed bodies, including absent content-length", async () => {
  const encoder = new TextEncoder();
  const allowed = await readBodyBytesLimited(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"name":"ok"}'));
        controller.close();
      },
    }),
    13,
  );
  assert.equal(new TextDecoder().decode(allowed), '{"name":"ok"}');

  await assert.rejects(
    readBodyBytesLimited(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("123456"));
          controller.enqueue(encoder.encode("7890"));
          controller.close();
        },
      }),
      9,
    ),
    RequestBodyTooLargeError,
  );
});
