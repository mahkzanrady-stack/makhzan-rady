import { describe, expect, it } from "vitest";
import { escapeSqlLikePattern } from "./modrator-orders.server";

describe("Modrator product-name fallback", () => {
  it("escapes SQL LIKE wildcard and escape characters", () => {
    expect(escapeSqlLikePattern("50%_\\special")).toBe("50\\%\\_\\\\special");
  });

  it("keeps ordinary names unchanged", () => {
    expect(escapeSqlLikePattern("منتج أساسي")).toBe("منتج أساسي");
  });
});
