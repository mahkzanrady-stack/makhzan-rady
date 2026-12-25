import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), secret: vi.fn() }));
vi.mock("./modrator-auth.server", () => ({ authenticateModratorRequest: mocks.auth }));
vi.mock("@/lib/oauth/vault.server", () => ({ optionalOAuthVaultSecret: mocks.secret }));

import { getModratorWebhookSecret } from "./modrator-webhook-secret.server";

const installation = "11111111-1111-4111-8111-111111111111";
const request = (init: RequestInit = {}) =>
  new Request("https://dafter.test/api/public/integrations/modrator/webhook-secret", {
    headers: {
      authorization: "Bearer valid-token",
      "x-dafter-installation-id": installation,
      ...init.headers,
    },
    ...init,
  });

describe("Modrator webhook secret endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ userId: "user-a", installationId: installation, error: null });
    mocks.secret.mockResolvedValue("a".repeat(32));
  });

  it.each(["orders:write", "delivery_catalog:read"])("returns the secret for %s", async () => {
    const response = await getModratorWebhookSecret(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ secret: "a".repeat(32) });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), [
      "orders:write",
      "delivery_catalog:read",
    ]);
  });

  it("returns 405 for non-GET requests", async () => {
    expect((await getModratorWebhookSecret(request({ method: "POST" }))).status).toBe(405);
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it("returns 401 for an invalid bearer token", async () => {
    mocks.auth.mockResolvedValue({ userId: null, error: "invalid_bearer_token" });
    expect((await getModratorWebhookSecret(request())).status).toBe(401);
  });

  it("returns 403 for insufficient scope or installation mismatch", async () => {
    mocks.auth.mockResolvedValue({ userId: null, error: "insufficient_scope" });
    expect((await getModratorWebhookSecret(request())).status).toBe(403);
    mocks.auth.mockResolvedValue({ userId: "user-a", installationId: installation, error: null });
    expect(
      (
        await getModratorWebhookSecret(
          request({
            headers: { "x-dafter-installation-id": "22222222-2222-4222-8222-222222222222" },
          }),
        )
      ).status,
    ).toBe(403);
  });

  it.each(["", "short", "x".repeat(513)])("returns 503 for an invalid secret", async (secret) => {
    mocks.secret.mockResolvedValue(secret);
    expect((await getModratorWebhookSecret(request())).status).toBe(503);
  });
});
