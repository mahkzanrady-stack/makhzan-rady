import { requiredOAuthVaultSecret } from "./vault.server";

const encoder = new TextEncoder();

function webCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) throw new Error("secure_crypto_unavailable");
  return globalThis.crypto;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function activeKeyVersion(): Promise<number> {
  const version = Number.parseInt(
    await requiredOAuthVaultSecret("OAUTH_ENCRYPTION_KEY_VERSION"),
    10,
  );
  if (!Number.isSafeInteger(version) || version < 1 || version > 99)
    throw new Error("oauth_encryption_key_version_invalid");
  return version;
}

async function encryptionKey(version: number): Promise<Uint8Array> {
  const value = await requiredOAuthVaultSecret(`OAUTH_ENCRYPTION_KEY_V${version}` as never);
  if (!/^[0-9a-fA-F]{64}$/.test(value))
    throw new Error(`oauth_encryption_key_v${version}_not_configured`);
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  webCrypto().getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await webCrypto().subtle.digest("SHA-256", encoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await webCrypto().subtle.digest("SHA-256", encoder.encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

export type EncryptedValue = { ciphertext: string; iv: string; tag: string; keyVersion: number };

export async function encryptSecret(plaintext: string): Promise<EncryptedValue> {
  const crypto = webCrypto();
  const keyVersion = await activeKeyVersion();
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(await encryptionKey(keyVersion)),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, tagLength: 128 },
      key,
      encoder.encode(plaintext),
    ),
  );
  const ciphertext = encrypted.slice(0, -16);
  const tag = encrypted.slice(-16);
  return {
    ciphertext: bytesToBase64Url(ciphertext),
    iv: bytesToHex(iv),
    tag: bytesToHex(tag),
    keyVersion,
  };
}

export async function decryptSecret(value: EncryptedValue): Promise<string> {
  const crypto = webCrypto();
  const hexToBytes = (hex: string) =>
    Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
  const iv = hexToBytes(value.iv);
  const tag = hexToBytes(value.tag);
  const ciphertext = base64UrlToBytes(value.ciphertext);
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(await encryptionKey(value.keyVersion)),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    combined,
  );
  return new TextDecoder().decode(plaintext);
}
