import { parseBasicAuthHeader } from "./crypto";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept",
};

export function oauthJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      pragma: "no-cache",
      ...CORS_HEADERS,
    },
  });
}

export function oauthCorsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function parseOAuthPostParams(
  request: Request,
): Promise<{ ok: true; params: Record<string, string>; clientId: string; clientSecret: string | null } | { ok: false }> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  const raw = await request.text();
  if (raw.length > 32_768) return { ok: false };

  const params: Record<string, string> = {};
  if (contentType.includes("application/json")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false };
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string") params[key] = value;
      }
    } catch {
      return { ok: false };
    }
  } else {
    const form = new URLSearchParams(raw);
    form.forEach((value, key) => {
      params[key] = value;
    });
  }

  const basic = parseBasicAuthHeader(request.headers.get("authorization"));
  const clientId = basic?.clientId ?? params["client_id"] ?? "";
  const clientSecret = basic?.clientSecret ?? params["client_secret"] ?? null;

  return { ok: true, params, clientId, clientSecret };
}