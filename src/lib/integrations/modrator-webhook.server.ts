import { requiredOAuthVaultSecret } from "@/lib/oauth/vault.server";
import { constantTimeEqual } from "@/lib/oauth/crypto.server";

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function parseSignature(value: string | null): string | null {
  if (!value?.startsWith("sha256=")) return null;
  const signature = value.slice("sha256=".length).trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(signature) ? signature : null;
}

export async function verifyModratorWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): Promise<boolean> {
  const expected = parseSignature(signatureHeader);
  if (!expected) return false;
  const secret = await requiredOAuthVaultSecret("MODRATOR_WEBHOOK_SECRET");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  return constantTimeEqual(bytesToHex(new Uint8Array(digest)), expected);
}
