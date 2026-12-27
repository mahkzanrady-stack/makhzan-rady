/**
 * Shared helpers for the v1 integration API routes (Phase 5):
 * - 1_000_000-byte body limit (`413 payload_too_large`)
 * - SHA-256 payload hashing for inbox idempotency
 * - Idempotency on `(user_id, installation_id, event_key)`:
 *   same key + same hash -> previous result with `duplicate: true`;
 *   same key + different hash -> `409 idempotency_payload_conflict`.
 * - `cache-control: no-store` on every response.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const MAX_INTEGRATION_BODY_BYTES = 1_000_000;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Canonical JSON stringify (sorted keys) so payload hashing is stable. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export async function payloadHash(body: unknown): Promise<string> {
  return sha256Hex(canonicalJson(body));
}

export type BodyReadResult =
  | { ok: true; body: unknown; rawText: string }
  | { ok: false; response: Response };

export async function readJsonBodyWithinLimit(request: Request): Promise<BodyReadResult> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_INTEGRATION_BODY_BYTES) {
    return { ok: false, response: jsonResponse({ error: "payload_too_large" }, 413) };
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_INTEGRATION_BODY_BYTES) {
    return { ok: false, response: jsonResponse({ error: "payload_too_large" }, 413) };
  }

  if (!rawText.trim()) {
    return { ok: true, body: {}, rawText };
  }

  try {
    return { ok: true, body: JSON.parse(rawText) as unknown, rawText };
  } catch {
    return { ok: false, response: jsonResponse({ error: "invalid_json" }, 400) };
  }
}

export type InboxLookup =
  | { kind: "new" }
  | { kind: "duplicate"; result: unknown }
  | { kind: "conflict" };

export async function lookupInboxEvent(input: {
  userId: string;
  installationId: string;
  eventKey: string;
  payloadHash: string;
}): Promise<InboxLookup> {
  const { data } = await (supabaseAdmin as any)
    .from("integration_inbox_events")
    .select("payload_hash, result")
    .eq("user_id", input.userId)
    .eq("installation_id", input.installationId)
    .eq("event_key", input.eventKey)
    .maybeSingle();

  if (!data) return { kind: "new" };
  const row = data as { payload_hash: string; result: unknown };
  if (row.payload_hash !== input.payloadHash) return { kind: "conflict" };
  return { kind: "duplicate", result: row.result };
}

export async function recordInboxEvent(input: {
  userId: string;
  installationId: string;
  appSlug: string;
  environment: string;
  eventKey: string;
  eventType: string;
  payloadHash: string;
  orderId?: string | null;
  result: unknown;
}): Promise<void> {
  await (supabaseAdmin as any).from("integration_inbox_events").insert({
    user_id: input.userId,
    installation_id: input.installationId,
    app_slug: input.appSlug,
    environment: input.environment,
    event_key: input.eventKey,
    event_type: input.eventType,
    payload_hash: input.payloadHash,
    order_id: input.orderId ?? null,
    result: input.result as never,
  });
}

export function resolveEventKey(request: Request, body: unknown): string | null {
  const headerKey = request.headers.get("idempotency-key");
  if (headerKey && headerKey.trim().length > 0) return headerKey.trim();
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (typeof b["idempotency_key"] === "string" && b["idempotency_key"].trim().length > 0) {
      return b["idempotency_key"].trim();
    }
    if (typeof b["event_key"] === "string" && b["event_key"].trim().length > 0) {
      return b["event_key"].trim();
    }
  }
  return null;
}

export function asRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

export function parsePagination(url: URL, defaults?: { limit?: number; maxLimit?: number }) {
  const rawLimit = Number(url.searchParams.get("limit") ?? "");
  const rawOffset = Number(url.searchParams.get("offset") ?? "");
  const maxLimit = defaults?.maxLimit ?? 200;
  let limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : (defaults?.limit ?? 50);
  limit = Math.min(Math.max(limit, 1), maxLimit);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset };
}
