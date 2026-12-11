import { describe, expect, it } from "vitest";
import { INTEGRATION_SOURCES, modratorOrderSchema } from "./modrator-order-contract";
const base = { event: "order.updated", modrator_order_id: "order-1", occurred_at: "2026-12-11T20:00:00Z", customer: { name: "عميل", phone: "01000000000", governorate: "القاهرة", region: "المعادي" }, items: [{ name: "منتج", quantity: 1, unit_price: 100, cost_price: 50 }], financials: { items_subtotal: 100, shipping_fee: 25, total_cod_amount: 125 }, notes: "ملاحظة طلب" };
describe("Modrator order contract", () => {
  it("requires a valid timezone-qualified event time", () => { expect(modratorOrderSchema.safeParse({ ...base, occurred_at: "yesterday" }).success).toBe(false); expect(modratorOrderSchema.safeParse({ ...base, occurred_at: "2026-12-11T20:00:00" }).success).toBe(false); expect(modratorOrderSchema.safeParse(base).success).toBe(true); });
  it("keeps governorate and region separate from notes", () => { const data = modratorOrderSchema.parse(base); expect(data.customer?.governorate).toBe("القاهرة"); expect(data.customer?.region).toBe("المعادي"); expect(data.notes).toBe("ملاحظة طلب"); });
  it("rejects invalid installation identifiers", () => { expect(modratorOrderSchema.safeParse({ ...base, installation_id: "workspace" }).success).toBe(false); });
  it("products originate in Modrator", () => expect(INTEGRATION_SOURCES.products).toBe("Modrator"));
  it("shipping rates originate in Dafter", () => expect(INTEGRATION_SOURCES.shippingRates).toBe("Dafter"));
  it("agents originate in Dafter", () => expect(INTEGRATION_SOURCES.agents).toBe("Dafter"));
  it("financial accounts originate in Dafter", () => expect(INTEGRATION_SOURCES.finance).toBe("Dafter"));
  it("advertising costs originate in Modrator", () => expect(INTEGRATION_SOURCES.advertisingCosts).toBe("Modrator"));
  it("expenses originate in Dafter", () => expect(INTEGRATION_SOURCES.expenses).toBe("Dafter"));
});
