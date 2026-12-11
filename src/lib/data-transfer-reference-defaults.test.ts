import { describe, expect, it } from "vitest";
import {
  DATA_TRANSFER_REFERENCE_DEFAULTS,
  displayReferenceContent,
  getDefaultReferenceContent,
  resolveReferenceContent,
} from "./data-transfer-reference-defaults";
import {
  ENTITY_CATALOG_ITEMS,
  EXACT_MATCH_ITEMS,
  NON_MATCHING_ITEMS,
  OUR_ITEMS,
  READINESS_OPTIONS,
  REFERENCE_FIELDS,
} from "./data-transfer-reference-structure";

describe("data transfer reference defaults", () => {
  it("preserves the 66 original items and appends only the two requested entities", () => {
    expect([OUR_ITEMS.length, NON_MATCHING_ITEMS.length, EXACT_MATCH_ITEMS.length]).toEqual([
      23, 18, 25,
    ]);
    expect(ENTITY_CATALOG_ITEMS).toEqual([
      "كتالوج الكيانات (Data Entities Catalog)",
      "حقول الكيانات (Entity Fields Registry)",
    ]);
    expect(OUR_ITEMS.length + NON_MATCHING_ITEMS.length + EXACT_MATCH_ITEMS.length).toBe(66);
    expect(
      OUR_ITEMS.length +
        NON_MATCHING_ITEMS.length +
        EXACT_MATCH_ITEMS.length +
        ENTITY_CATALOG_ITEMS.length,
    ).toBe(68);
  });

  it("offers the five approved readiness assessments", () => {
    expect(READINESS_OPTIONS.map(({ value }) => value)).toEqual([
      "ready_for_test",
      "tested_and_ready",
      "incomplete",
      "configuration_errors",
      "needs_external_info",
    ]);
  });

  it("keeps four independently persisted note fields per item", () => {
    expect(REFERENCE_FIELDS.map(({ side }) => side)).toEqual([
      "ours", "other", "external", "other_requests",
    ]);
    expect(new Set(REFERENCE_FIELDS.map(({ side }) => side)).size).toBe(4);
  });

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
