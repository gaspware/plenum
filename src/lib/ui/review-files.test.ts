import { expect, test } from "vitest";

import { fileDiffs, reviewMessage } from "./diff";

test("a diff is cut into files, and the flagged ones become a message", () => {
  const diff = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b c.ts b/b c.ts\n@@ -0,0 +1 @@\n+z\n";
  expect(fileDiffs(diff)).toEqual([{ path: "a.ts", lines: ["@@ -1 +1 @@", "-x", "+y"] }, { path: "b c.ts", lines: ["@@ -0,0 +1 @@", "+z"] }]);
  expect(reviewMessage([{ path: "a.ts", note: " keep x " }, { path: "b c.ts" }]))
    .toBe("Please change these files:\n- a.ts: keep x\n- b c.ts");
});
