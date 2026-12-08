import { describe, expect, it } from "vitest";
import {
  DATA_TRANSFER_REFERENCE_DEFAULTS,
  displayReferenceContent,
  getDefaultReferenceContent,
  resolveReferenceContent,
} from "./data-transfer-reference-defaults";

describe("data transfer reference defaults", () => {
  it("contains exactly the 23 application-owned fields with stable keys", () => {
    expect(DATA_TRANSFER_REFERENCE_DEFAULTS).toHaveLength(23);
    expect(
      DATA_TRANSFER_REFERENCE_DEFAULTS.map(
        ({ section_id, item_index, side }) => `${section_id}:${item_index}:${side}`,
      ),
    ).toEqual(Array.from({ length: 23 }, (_, index) => `ours:${index + 1}:ours`));
  });

  it("provides non-empty default documentation for every indexed item", () => {
    for (let itemIndex = 1; itemIndex <= 23; itemIndex += 1) {
      expect(getDefaultReferenceContent("ours", itemIndex, "ours")?.trim()).toBeTruthy();
    }
    expect(getDefaultReferenceContent("ours", 24, "ours")).toBeUndefined();
    expect(getDefaultReferenceContent("non-matching", 1, "ours")).toBeUndefined();
  });

  it("keeps saved non-empty content ahead of the default", () => {
    expect(resolveReferenceContent("saved text", "default text")).toBe("saved text");
    expect(resolveReferenceContent("  saved text  ", "default text")).toBe("  saved text  ");
  });

  it("shows the default for an absent, empty, or whitespace-only saved value", () => {
    expect(resolveReferenceContent(undefined, "default text")).toBe("default text");
    expect(resolveReferenceContent("", "default text")).toBe("default text");
    expect(resolveReferenceContent("   ", "default text")).toBe("default text");
  });

  it("keeps an intentionally empty local draft editable instead of restoring the default", () => {
    expect(displayReferenceContent("", "default text", true)).toBe("");
    expect(displayReferenceContent("draft", "default text", true)).toBe("draft");
    expect(displayReferenceContent("", "default text", false)).toBe("default text");
  });

  it("does not synthesize a default outside the documented first section", () => {
    expect(resolveReferenceContent(undefined, undefined)).toBe("");
    expect(getDefaultReferenceContent("exact-match", 1, "other")).toBeUndefined();
  });
});
