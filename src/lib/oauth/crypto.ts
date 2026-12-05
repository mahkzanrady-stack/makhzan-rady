const textEncoder = new TextEncoder();
const OAUTH_SECRET_AAD = textEncoder.encode("dafter-oauth-secret:v1");
const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_base64url");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function generatePrefixedToken(prefix: string, byteLength = 32): string {
  return `${prefix}_${randomBase64Url(byteLength)}`;
}

export async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return new Uint8Array(digest);
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = await sha256Bytes(value);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(left: string, right: string): boolean {
  const maxLength = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < maxLength; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function isValidPkceChallenge(challenge: string): boolean {
  return PKCE_CHALLENGE_RE.test(challenge);
}

export async function computePkceS256Challenge(verifier: string): Promise<string> {
  const digest = await sha256Bytes(verifier);
  return toBase64Url(digest);
}

export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}> {
  const codeVerifier = randomBase64Url(48);
  const codeChallenge = await computePkceS256Challenge(codeVerifier);
  return { codeVerifier, codeChallenge, codeChallengeMethod: "S256" };
}

export async function verifyPkceS256(
  verifier: string,
  expectedChallenge: string,
): Promise<boolean> {
  if (!PKCE_VERIFIER_RE.test(verifier) || !PKCE_CHALLENGE_RE.test(expectedChallenge)) {
    return false;
  }
  const computed = await computePkceS256Challenge(verifier);
  return constantTimeEqual(computed, expectedChallenge);
}

async function deriveAesKey(keyMaterial: string, usage: KeyUsage): Promise<CryptoKey> {
  const trimmed = keyMaterial.trim();
  if (trimmed.length < 32) {
    throw new Error("invalid_oauth_encryption_key");
  }
  const raw = await sha256Bytes(`dafter-oauth-key:v1:${trimmed}`);
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return crypto.subtle.importKey("raw", copy.buffer, "AES-GCM", false, [usage]);
}

export async function encryptOAuthSecret(plaintext: string, keyMaterial: string): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await deriveAesKey(keyMaterial, "encrypt");
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv).buffer,
      additionalData: new Uint8Array(OAUTH_SECRET_AAD).buffer,
      tagLength: 128,
    },
    key,
    textEncoder.encode(plaintext),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptOAuthSecret(ciphertext: string, keyMaterial: string): Promise<string> {
  const parts = ciphertext.split(".");
  const [version, encodedIv, encodedBody] = parts;
  if (parts.length !== 3 || version !== "v1" || !encodedIv || !encodedBody) {
    throw new Error("invalid_oauth_ciphertext");
  }
  const iv = fromBase64Url(encodedIv);
  if (iv.byteLength !== 12) throw new Error("invalid_oauth_ciphertext");
  const body = fromBase64Url(encodedBody);
  const key = await deriveAesKey(keyMaterial, "decrypt");
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv).buffer,
      additionalData: new Uint8Array(OAUTH_SECRET_AAD).buffer,
      tagLength: 128,
    },
    key,
    new Uint8Array(body).buffer,
  );
  return new TextDecoder().decode(plaintext);
}

export function parseBasicAuthHeader(
  header: string | null,
): { clientId: string; clientSecret: string } | null {
  if (!header || !header.startsWith("Basic ")) return null;
  const encoded = header.slice(6).trim();
  if (!encoded) return null;
  try {
    const decoded = atob(encoded);
    const separator = decoded.indexOf(":");
    if (separator < 1) return null;
    const rawId = decoded.slice(0, separator);
    const rawSecret = decoded.slice(separator + 1);
    return {
      clientId: decodeURIComponent(rawId),
      clientSecret: decodeURIComponent(rawSecret),
    };
  } catch {
    return null;
  }
}