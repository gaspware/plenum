import { describe, expect, it } from "vitest";

import { sideBySide } from "./diff";
import { findFiles, remember } from "./lists";
import { matches } from "./shortcuts";

describe("findFiles", () => {
  const paths = ["src/app/page.tsx", "src/page-list/a.ts", "docs/pa_ge.md", "src/lib/homepage.ts"];
  it("ranks file names before paths and scattered letters", () => {
    expect(findFiles(paths, "Page")).toEqual(["src/app/page.tsx", "src/lib/homepage.ts", "src/page-list/a.ts", "docs/pa_ge.md"]);
    expect(findFiles(paths, "zzz")).toEqual([]);
  });
});

describe("remember", () => {
  it("moves a repeat to the front and caps the list", () => {
    expect(remember(["a", "b", "c"], "c", 2)).toEqual(["c", "a"]);
  });
});

describe("matches", () => {
  const press = { code: "KeyP", key: "p", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  it("tells quick open from plan mode", () => {
    expect(matches("quickOpen", { ...press, metaKey: true })).toBe(true);
    expect(matches("quickOpen", { ...press, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(matches("planMode", { ...press, altKey: true, key: "π" })).toBe(true);
    expect(matches("planMode", press)).toBe(false);
  });
});

describe("sideBySide", () => {
  it("pairs removed and added lines and numbers both sides", () => {
    const diff = "diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n@@ -3,3 +3,3 @@\n same\n-old\n--- dashes\n+new\n end\n";
    const cell = (line: number, text: string, changed = true) => ({ line, text, changed });
    expect(sideBySide(diff)).toEqual([
      { header: "diff --git a/f b/f" },
      { header: "@@ -3,3 +3,3 @@" },
      { left: cell(3, "same", false), right: cell(3, "same", false) },
      { left: cell(4, "old"), right: cell(4, "new") },
      { left: cell(5, "-- dashes"), right: null },
      { left: cell(6, "end", false), right: cell(5, "end", false) },
    ]);
  });
});
