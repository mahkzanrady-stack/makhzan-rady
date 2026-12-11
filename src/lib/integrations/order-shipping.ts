/** Outbound shipping values are taken from the current Dafter order, never a queued partner payload. */
export function applyDafterShipping(payload: Record<string, unknown>, confirmed: boolean, amount: number): Record<string, unknown> {
  const result = { ...payload };
  for (const key of ["shipping_cost", "shipping_fee", "shipping_amount"]) {
    if (key in result) {
      if (confirmed) result[key] = amount;
      else delete result[key];
    }
  }
  if (!confirmed) { delete result["total_cod_amount"]; delete result["cod_amount"]; }
  const financials = result["financials"];
  if (financials && typeof financials === "object" && !Array.isArray(financials))
    result["financials"] = applyDafterShipping(financials as Record<string, unknown>, confirmed, amount);
  return result;
}
