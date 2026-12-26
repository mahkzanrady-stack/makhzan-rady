/** Outbound shipping values are taken from the current Dafter order, never a queued partner payload. */
export function applyDafterShipping(
  payload: Record<string, unknown>,
  confirmed: boolean,
  amount: number,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...payload };
  if (confirmed) {
    result["shipping_fee"] = amount;
    result["shipping_cost_confirmed"] = true;
    for (const key of ["shipping_cost", "shipping_amount"]) {
      if (key in result) result[key] = amount;
    }
  } else {
    result["shipping_fee"] = null;
    result["shipping_cost_confirmed"] = false;
    delete result["shipping_cost"];
    delete result["shipping_amount"];
    delete result["total_cod_amount"];
    delete result["cod_amount"];
  }
  const financials = result["financials"];
  if (financials && typeof financials === "object" && !Array.isArray(financials)) {
    result["financials"] = applyDafterShipping(
      financials as Record<string, unknown>,
      confirmed,
      amount,
    );
  }
  return result;
}
