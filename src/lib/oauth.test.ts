import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  pkceChallenge,
  randomToken,
  sha256Hex,
} from "./oauth/crypto.server";
import { getDafterBaseUrl } from "./oauth/provider.server";

const testEnvNames = [
  "OAUTH_ENCRYPTION_KEY",
  "OAUTH_ENCRYPTION_KEY_V1",
  "OAUTH_ENCRYPTION_KEY_V2",
  "OAUTH_ENCRYPTION_KEY_VERSION",
  "DAFTER_APP_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_URL",
  "NODE_ENV",
] as const;
const originalTestEnv = Object.fromEntries(
  testEnvNames.map((name) => [name, process.env[name]]),
) as Record<(typeof testEnvNames)[number], string | undefined>;

beforeEach(() => {
  process.env["NODE_ENV"] = "test";
  delete process.env["DAFTER_APP_URL"];
  delete process.env["VERCEL_PROJECT_PRODUCTION_URL"];
  delete process.env["VERCEL_URL"];
  process.env["OAUTH_ENCRYPTION_KEY_V1"] =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env["OAUTH_ENCRYPTION_KEY_V2"] =
    "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
  process.env["OAUTH_ENCRYPTION_KEY_VERSION"] = "1";
});

afterEach(() => {
  for (const name of testEnvNames) {
    const original = originalTestEnv[name];
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  }
});

describe("OAuth crypto and security", () => {
  it("uses deterministic SHA-256 and PKCE encodings", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    const challenge = await pkceChallenge(
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~",
    );
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await pkceChallenge("same-verifier")).toBe(await pkceChallenge("same-verifier"));
  });

  it("generates distinct URL-safe OAuth values", () => {
    const first = randomToken(32);
    const second = randomToken(32);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it("compares credentials safely for equality and mismatched lengths", () => {
    expect(constantTimeEqual("a".repeat(64), "a".repeat(64))).toBe(true);
    expect(constantTimeEqual("a".repeat(64), "b".repeat(64))).toBe(false);
    expect(constantTimeEqual("short", "longer")).toBe(false);
  });

  it("encrypts AES-256-GCM with unique IVs and rejects the wrong key", async () => {
    const first = await encryptSecret("refresh-token-example");
    const second = await encryptSecret("refresh-token-example");
    expect(first.keyVersion).toBe(1);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe("refresh-token-example");
    expect(await decryptSecret(first)).toBe("refresh-token-example");

    process.env["OAUTH_ENCRYPTION_KEY_V1"] =
      "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
    await expect(decryptSecret(first)).rejects.toThrow();
  });

  it("encrypts and decrypts with the rotated key version", async () => {
    process.env["OAUTH_ENCRYPTION_KEY_VERSION"] = "2";
    const rotated = await encryptSecret("rotated-refresh-token");
    expect(rotated.keyVersion).toBe(2);
    await expect(decryptSecret(rotated)).resolves.toBe("rotated-refresh-token");
  });
});

describe("Dafter OAuth issuer URL", () => {
  it("uses the configured canonical origin instead of forwarded host headers", async () => {
    process.env["DAFTER_APP_URL"] = "https://dafter.example";
    const request = new Request("http://localhost:5173/api/public/oauth/metadata", {
      headers: { "x-forwarded-host": "attacker.example", "x-forwarded-proto": "https" },
    });
    await expect(getDafterBaseUrl(request)).resolves.toBe("https://dafter.example");
  });

  it("falls back to the request origin outside production", async () => {
    delete process.env["DAFTER_APP_URL"];
    const request = new Request("http://localhost:5173/api/public/oauth/metadata");
    await expect(getDafterBaseUrl(request)).resolves.toBe("http://localhost:5173");
  });

  it("resolves from the HTTPS request origin in production without a configured canonical origin", async () => {
    delete process.env["DAFTER_APP_URL"];
    delete process.env["VERCEL_PROJECT_PRODUCTION_URL"];
    delete process.env["VERCEL_URL"];
    process.env["NODE_ENV"] = "production";
    const request = new Request(
      "https://makhzan-shahn-asaasy.vercel.app/api/public/oauth/metadata",
    );
    await expect(getDafterBaseUrl(request)).resolves.toBe(
      "https://makhzan-shahn-asaasy.vercel.app",
    );
  });

  it("prefers the production Vercel domain over VERCEL_URL and the request origin", async () => {
    process.env["NODE_ENV"] = "production";
    process.env["VERCEL_PROJECT_PRODUCTION_URL"] = "makhzan-shahn-asaasy.vercel.app";
    process.env["VERCEL_URL"] = "preview-123.vercel.app";
    const request = new Request("http://localhost:5173/api/public/oauth/metadata");
    await expect(getDafterBaseUrl(request)).resolves.toBe(
      "https://makhzan-shahn-asaasy.vercel.app",
    );
  });

  it("uses VERCEL_URL when the production Vercel domain is unavailable", async () => {
    process.env["NODE_ENV"] = "production";
    process.env["VERCEL_URL"] = "https://preview-123.vercel.app/";
    const request = new Request("http://localhost:5173/api/public/oauth/metadata");
    await expect(getDafterBaseUrl(request)).resolves.toBe("https://preview-123.vercel.app");
  });

  it("rejects an insecure non-loopback request origin", async () => {
    process.env["NODE_ENV"] = "production";
    const request = new Request("http://dafter.example/api/public/oauth/metadata");
    await expect(getDafterBaseUrl(request)).rejects.toThrow("dafter_app_url_must_use_https");
  });
});
