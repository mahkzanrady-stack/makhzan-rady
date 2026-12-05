export const API_SCOPES = [
  "orders.read",
  "orders.write",
  "products.read",
  "products.write",
  "customers.read",
  "customers.write",
  "shipments.read",
  "shipments.write",
  "inventory.read",
  "inventory.write",
  "warehouses.read",
  "warehouses.write",
  "accounting.read",
  "accounting.write",
  "invoices.read",
  "invoices.write",
  "reports.read",
  "webhooks.manage",
  "api_logs.read",
] as const;

export type ApiScope = (typeof API_SCOPES)[number];
export type ApiEnvironment = "test" | "live";

const scopeSet = new Set<string>(API_SCOPES);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeApiScopes(input: unknown): ApiScope[] {
  if (!Array.isArray(input)) throw new Error("invalid_scopes");
  const values = [...new Set(input.filter((value): value is string => typeof value === "string"))];
  if (values.some((scope) => !scopeSet.has(scope))) throw new Error("unknown_scope");
  return values.sort() as ApiScope[];
}

export function hasApiScope(scopes: readonly string[], required: ApiScope): boolean {
  return scopes.includes(required) && scopes.every((scope) => scopeSet.has(scope));
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export async function generateApiKey(environment: ApiEnvironment): Promise<string> {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  return `dft_${environment}_${toBase64Url(random)}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeStringEqual(left: string, right: string): boolean {
  const maxLength = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < maxLength; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

export async function signWebhook(
  secret: string,
  timestamp: number,
  rawBody: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${rawBody}`),
  );
  return `sha256=${Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function encodeCursor(value: { id: string; created_at: string }): string {
  if (!uuidPattern.test(value.id) || !Number.isFinite(Date.parse(value.created_at))) {
    throw new Error("invalid_cursor_value");
  }
  return toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ id: value.id, created_at: new Date(value.created_at).toISOString() }),
    ),
  );
}

export function decodeCursor(value: string | null): { id: string; created_at: string } | null {
  if (!value) return null;
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_cursor");
  try {
    const parsed = JSON.parse(fromBase64Url(value)) as { id?: unknown; created_at?: unknown };
    if (typeof parsed.id !== "string" || !uuidPattern.test(parsed.id)) throw new Error();
    if (typeof parsed.created_at !== "string" || !Number.isFinite(Date.parse(parsed.created_at)))
      throw new Error();
    return { id: parsed.id, created_at: new Date(parsed.created_at).toISOString() };
  } catch {
    throw new Error("invalid_cursor");
  }
}

export function isUuid(value: string): boolean {
  return uuidPattern.test(value);
}

export class RequestBodyTooLargeError extends Error {
  constructor() {
    super("request_body_too_large");
    this.name = "RequestBodyTooLargeError";
  }
}

/** Read a request body while enforcing a byte limit on the actual stream. */
export async function readBodyBytesLimited(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error("invalid_body_limit");
  if (!body) return new Uint8Array();

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

const secretField = /authorization|api[_-]?key|token|secret|password|cookie/i;
const privateField = /phone|mobile|address/i;

export function maskSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[TRUNCATED]";
  if (Array.isArray(value))
    return value.slice(0, 30).map((item) => maskSensitiveData(item, depth + 1));
  if (!value || typeof value !== "object")
    return typeof value === "string" && value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (secretField.test(key)) output[key] = "[REDACTED]";
    else if (privateField.test(key)) output[key] = item == null ? item : "[MASKED]";
    else output[key] = maskSensitiveData(item, depth + 1);
  }
  return output;
}

export function safeRequestId(value: string | null): string {
  if (value && /^[A-Za-z0-9._:-]{1,80}$/.test(value)) return value;
  return crypto.randomUUID();
}
