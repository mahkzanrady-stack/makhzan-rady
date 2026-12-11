import { describe, expect, it } from "vitest";
import { applyDafterShipping } from "./order-shipping";
describe("Dafter-owned shipping", () => {
  it("does not send shipping or COD until Dafter defines shipping", () => {
    const payload = { status: "delivered", shipping_fee: 999, shipping_cost: 999, total_cod_amount: 1099, financials: { items_subtotal: 100, shipping_fee: 999, total_cod_amount: 1099 } };
    expect(applyDafterShipping(payload,false,0)).toEqual({ status: "delivered", financials: { items_subtotal: 100 } });
    expect(payload.shipping_fee).toBe(999);
  });
  it("sends Dafter shipping, not the queued partner amount, after confirmation", () => {
    expect(applyDafterShipping({ shipping_fee: 999, financials: { shipping_cost: 999 } },true,40)).toEqual({ shipping_fee: 40, financials: { shipping_cost: 40 } });
  });
  it("allows explicitly confirmed free shipping", () => expect(applyDafterShipping({ shipping_fee: 999 },true,0)).toEqual({ shipping_fee: 0 }));
});
