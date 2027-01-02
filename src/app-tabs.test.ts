import { describe, expect, it } from "vitest";
import { resolveSavedTab, tabsForPlatform, type AppTab } from "./app-tabs";

const tabs: AppTab[] = [
  { id: "a", label: "A" },
  { id: "desk", label: "Desk", desktopOnly: true },
  { id: "b", label: "B" },
];

describe("tabsForPlatform", () => {
  it("keeps every tab on desktop", () => {
    expect(tabsForPlatform(tabs, true).map((t) => t.id)).toEqual(["a", "desk", "b"]);
  });

  it("hides desktop-only tabs on the web, keeping the rest in order", () => {
    expect(tabsForPlatform(tabs, false).map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("resolveSavedTab", () => {
  it("returns the saved tab when it is available", () => {
    expect(resolveSavedTab(tabs, "b")).toBe("b");
  });

  it("falls back to the first tab when nothing is saved or the id is unknown", () => {
    expect(resolveSavedTab(tabs, null)).toBe("a");
    expect(resolveSavedTab(tabs, "gone")).toBe("a");
  });

  it("falls back when the saved tab was desktop-only and the list excludes it (web)", () => {
    expect(resolveSavedTab(tabsForPlatform(tabs, false), "desk")).toBe("a");
  });
});
