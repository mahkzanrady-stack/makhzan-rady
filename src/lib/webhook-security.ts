const textEncoder = new TextEncoder();
const WEBHOOK_SECRET_AAD = textEncoder.encode("dafter-webhook-secret:v1");

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_ciphertext");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function parseEncryptionKey(material: string): Uint8Array {
  const value = material.trim();
  let bytes: Uint8Array;
  if (value.startsWith("hex:")) {
    const hex = value.slice(4);
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("invalid_webhook_encryption_key");
    bytes = Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
  } else {
    const encoded = value.startsWith("base64:") ? value.slice(7) : value;
    try {
      const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
      bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    } catch {
      throw new Error("invalid_webhook_encryption_key");
    }
  }
  if (bytes.byteLength !== 32) throw new Error("invalid_webhook_encryption_key");
  return bytes;
}

async function importEncryptionKey(material: string, usage: KeyUsage): Promise<CryptoKey> {
  const keyBytes = new Uint8Array(parseEncryptionKey(material));
  return crypto.subtle.importKey("raw", keyBytes.buffer, "AES-GCM", false, [usage]);
}

export function generateWebhookSecret(): string {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  return `whsec_${toBase64Url(random)}`;
}

export async function encryptWebhookSecret(secret: string, keyMaterial: string): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await importEncryptionKey(keyMaterial, "encrypt");
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv).buffer,
      additionalData: new Uint8Array(WEBHOOK_SECRET_AAD).buffer,
      tagLength: 128,
    },
    key,
    textEncoder.encode(secret),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptWebhookSecret(
  ciphertext: string,
  keyMaterial: string,
): Promise<string> {
  const [version, encodedIv, encodedCiphertext, extra] = ciphertext.split(".");
  if (version !== "v1" || !encodedIv || !encodedCiphertext || extra !== undefined)
    throw new Error("invalid_ciphertext");
  const iv = fromBase64Url(encodedIv);
  if (iv.byteLength !== 12) throw new Error("invalid_ciphertext");
  const key = await importEncryptionKey(keyMaterial, "decrypt");
  const cleartext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv).buffer,
      additionalData: new Uint8Array(WEBHOOK_SECRET_AAD).buffer,
      tagLength: 128,
    },
    key,
    new Uint8Array(fromBase64Url(encodedCiphertext)).buffer,
  );
  return new TextDecoder().decode(cleartext);
}

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;
  const [a, b, c] = octets as [number, number, number, number];
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPublicIpv6(address: string): boolean {
  const value = address.toLowerCase().split("%", 1)[0] ?? "";
  if (value.includes(".")) {
    const mapped = value.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
    return mapped ? isPublicIpv4(mapped) : false;
  }
  const first = Number.parseInt(value.split(":")[0] || "0", 16);
  const second = Number.parseInt(value.split(":")[1] || "0", 16);
  // Only global-unicast 2000::/3 is permitted. This excludes loopback,
  // unique-local, link-local, multicast, unspecified and documentation space.
  return (
    Number.isFinite(first) &&
    first >= 0x2000 &&
    first <= 0x3fff &&
    first !== 0x2002 &&
    first !== 0x3fff &&
    !(first === 0x2001 && second <= 0x01ff) &&
    !value.startsWith("2001:db8:")
  );
}

export function isPublicIpAddress(address: string): boolean {
  const value = address.replace(/^\[|\]$/g, "");
  if (value.includes(":")) return isPublicIpv6(value);
  return isPublicIpv4(value);
}

async function resolvePublicDns(hostname: string): Promise<string[]> {
  const name = hostname.replace(/\.$/, "");
  const records: string[] = [];
  for (const type of ["A", "AAAA"] as const) {
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`;
    const response = await fetch(url, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(4000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("dns_resolution_failed");
    const result = (await response.json()) as {
      Status?: number;
      Answer?: Array<{ type?: number; data?: string }>;
    };
    if (result.Status !== 0 && result.Status !== 3) throw new Error("dns_resolution_failed");
    for (const answer of result.Answer ?? []) {
      if ((answer.type === 1 || answer.type === 28) && answer.data) records.push(answer.data);
    }
  }
  return records;
}

export async function validateWebhookUrl(
  input: string,
  resolveHost: (hostname: string) => Promise<string[]> = resolvePublicDns,
): Promise<string> {
  if (typeof input !== "string" || input.length > 2048) throw new Error("invalid_webhook_url");
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("invalid_webhook_url");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== "443")
  ) {
    throw new Error("webhook_https_required");
  }
  const hostname = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".test")
  ) {
    throw new Error("webhook_private_host_blocked");
  }

  if (hostname.includes(":")) {
    if (!isPublicIpv6(hostname)) throw new Error("webhook_private_host_blocked");
  } else if (/^[\d.]+$/.test(hostname)) {
    if (!isPublicIpv4(hostname)) throw new Error("webhook_private_host_blocked");
  } else {
    if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(hostname))
      throw new Error("invalid_webhook_url");
    const addresses = await resolveHost(hostname);
    if (!addresses.length || addresses.some((address) => !isPublicIpAddress(address)))
      throw new Error("webhook_private_host_blocked");
  }
  return url.toString();
}
