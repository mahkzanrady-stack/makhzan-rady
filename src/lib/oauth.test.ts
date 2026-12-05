import assert from "node:assert/strict";
import { test } from "node:test";
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  pkceChallenge,
  randomToken,
  sha256Hex,
} from "./oauth/crypto.server.ts";

process.env["OAUTH_ENCRYPTION_KEY"] =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env["OAUTH_ENCRYPTION_KEY_VERSION"] = "1";

test("SHA-256 and PKCE use the expected deterministic encoding", async () => {
  assert.equal(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  const challenge = await pkceChallenge(
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~",
  );
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await pkceChallenge("same-verifier"), await pkceChallenge("same-verifier"));
});

test("random OAuth values are URL-safe and differ", () => {
  const first = randomToken(32);
  const second = randomToken(32);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
});

test("credential comparison handles equality and mismatched lengths", () => {
  assert.equal(constantTimeEqual("a".repeat(64), "a".repeat(64)), true);
  assert.equal(constantTimeEqual("a".repeat(64), "b".repeat(64)), false);
  assert.equal(constantTimeEqual("short", "longer"), false);
});

test("AES-256-GCM encrypts with unique IVs and decrypts only with the right key", async () => {
  const first = await encryptSecret("refresh-token-example");
  const second = await encryptSecret("refresh-token-example");
  assert.equal(first.keyVersion, 1);
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, "refresh-token-example");
  assert.equal(await decryptSecret(first), "refresh-token-example");
  process.env["OAUTH_ENCRYPTION_KEY_V1"] =
    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
  await assert.rejects(() => decryptSecret(first));
  delete process.env["OAUTH_ENCRYPTION_KEY_V1"];
});
