import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  isPublicIpAddress,
  validateWebhookUrl,
} from "./webhook-security.ts";

const keyOne = `hex:${"11".repeat(32)}`;
const keyTwo = `hex:${"22".repeat(32)}`;

test("webhook secrets are encrypted with authenticated AES-GCM and round-trip only with the key", async () => {
  const secret = "whsec_test_secret_value";
  const encrypted = await encryptWebhookSecret(secret, keyOne);
  assert.match(encrypted, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.notEqual(encrypted, secret);
  assert.equal(await decryptWebhookSecret(encrypted, keyOne), secret);
  await assert.rejects(decryptWebhookSecret(encrypted, keyTwo));
  await assert.rejects(encryptWebhookSecret(secret, "not-a-key"), /invalid_webhook_encryption_key/);
});

test("webhook URL validation rejects insecure, credentialed, local and private destinations", async () => {
  const resolver = async () => ["8.8.8.8"];
  await assert.rejects(
    validateWebhookUrl("http://hooks.example.com", resolver),
    /webhook_https_required/,
  );
  await assert.rejects(
    validateWebhookUrl("https://user:pass@hooks.example.com", resolver),
    /webhook_https_required/,
  );
  await assert.rejects(
    validateWebhookUrl("https://localhost", resolver),
    /webhook_private_host_blocked/,
  );
  await assert.rejects(
    validateWebhookUrl("https://192.168.1.10/hook", resolver),
    /webhook_private_host_blocked/,
  );
  await assert.rejects(
    validateWebhookUrl("https://hook.example.com", async () => ["203.0.113.20"]),
    /webhook_private_host_blocked/,
  );
  assert.equal(
    await validateWebhookUrl("https://hooks.example.com/api", resolver),
    "https://hooks.example.com/api",
  );
});

test("public IP allowlist excludes private, loopback, link-local, mapped-private and reserved ranges", () => {
  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.1.1",
    "172.16.0.1",
    "192.168.0.1",
    "198.18.0.1",
    "203.0.113.2",
    "224.0.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "2001:0::1",
    "2002:7f00:1::",
    "3fff::1",
    "::ffff:127.0.0.1",
  ]) {
    assert.equal(isPublicIpAddress(address), false, `${address} must not be public`);
  }
  for (const address of ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"]) {
    assert.equal(isPublicIpAddress(address), true, `${address} should be public`);
  }
});
