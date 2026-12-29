import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: vi.fn(), rpc: vi.fn() },
}));
vi.mock("@/lib/oauth/vault.server", () => ({
  optionalOAuthVaultSecret: vi.fn(async () => undefined),
  requiredOAuthVaultSecret: vi.fn(async () => "test-secret"),
}));

import { MAX_OUTBOX_ATTEMPTS as MODRATOR_MAX_ATTEMPTS } from "./modrator-dispatcher.server";
import { MAX_OUTBOX_ATTEMPTS as GENERIC_MAX_ATTEMPTS } from "./integration-dispatcher.server";
import { DAFTER_TO_MODRATOR_STATUS, MODRATOR_TO_DAFTER_STATUS } from "./modrator-order-contract";
import { getIntegrationAppConfig } from "./app-registry";

/**
 * Backward-compatibility guards for the existing Modrator integration,
 * using the REAL exported tables from `modrator-order-contract.ts` and
 * the REAL dispatcher constants (not local copies).
 */
describe("modrator backward compatibility (real contract tables)", () => {
  it("publishes the dedicated Modrator product receiver URL", () => {
    expect(
      getIntegrationAppConfig("modrator")?.deriveUrls("https://dafter.example")["products_url"],
    ).toBe("https://dafter.example/api/public/integrations/modrator/products");
  });

  it("keeps the legacy dispatcher attempt cap at 8 and the generic dispatcher shares it", () => {
    expect(MODRATOR_MAX_ATTEMPTS).toBe(8);
    expect(GENERIC_MAX_ATTEMPTS).toBe(8);
  });

  it("keeps the fixed 1:1 status conversion table identical to the real contract", () => {
    expect(DAFTER_TO_MODRATOR_STATUS).toEqual({
      new: "pending",
      confirmed: "confirmed",
      review: "review",
      postponed: "deferred",
      assigned: "shipped",
      received: "shipped",
      delivered: "delivered",
      partially_delivered: "partially_delivered",
      returned_partial: "partially_returned",
      returned_full: "returned",
      cancelled: "cancelled",
      redispatch: "redispatch",
    });
    expect(MODRATOR_TO_DAFTER_STATUS).toEqual({
      pending: "new",
      confirmed: "confirmed",
      review: "review",
      deferred: "postponed",
      shipped: "assigned",
      delivered: "delivered",
      partially_delivered: "partially_delivered",
      partially_returned: "returned_partial",
      returned: "returned_full",
      cancelled: "cancelled",
      redispatch: "redispatch",
    });
  });

  it("round-trips every Dafter status through the real tables (received collapses to assigned)", () => {
    for (const [dafter, modrator] of Object.entries(DAFTER_TO_MODRATOR_STATUS)) {
      expect(MODRATOR_TO_DAFTER_STATUS[modrator]).toBe(dafter === "received" ? "assigned" : dafter);
    }
  });
});
