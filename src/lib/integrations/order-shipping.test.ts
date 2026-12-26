import { describe, expect, it } from "vitest";
import { applyDafterShipping } from "./order-shipping";
describe("Dafter-owned shipping", () => {
  it("sends shipping_fee null with shipping_cost_confirmed false until Dafter defines shipping", () => {
    const payload = { status: "delivered", shipping_fee: 999, shipping_cost: 999, total_cod_amount: 1099, financials: { items_subtotal: 100, shipping_fee: 999, shipping_cost: 999, total_cod_amount: 1099 } };
    expect(applyDafterShipping(payload, false, 0)).toEqual({ status: "delivered", shipping_fee: null, shipping_cost_confirmed: false, financials: { items_subtotal: 100, shipping_fee: null, shipping_cost_confirmed: false } });
    expect(payload.shipping_fee).toBe(999);
  });
  it("sends Dafter shipping_fee with shipping_cost_confirmed true after confirmation", () => {
    expect(applyDafterShipping({ shipping_fee: 999, financials: { shipping_cost: 999 } }, true, 40)).toEqual({ shipping_fee: 40, shipping_cost_confirmed: true, financials: { shipping_fee: 40, shipping_cost_confirmed: true, shipping_cost: 40 } });
  });
  it("allows explicitly confirmed free shipping", () => expect(applyDafterShipping({ shipping_fee: 999 }, true, 0)).toEqual({ shipping_fee: 0, shipping_cost_confirmed: true }));
});
