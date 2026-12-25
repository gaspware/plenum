import { describe, expect, it } from "vitest";

import { findSecrets, markdown, withReport } from "./report";

describe("quality report", () => {
  it("names where a secret was added, not the secret", () => {
    const key = `AKIA${"A".repeat(16)}`;
    expect(findSecrets(`+++ b/a.env\n@@ -0,0 +3 @@\n+KEY=${key}`)).toEqual(["AWS access key in a.env:3"]);
  });

  it("replaces the last report in the description", () => {
    const report = markdown({ speed: false, accessibility: false, security: { secrets: [], advisories: [], problems: [] } }, "abcdef123");
    const once = withReport("Body", report);
    expect(withReport(once, report)).toBe(once);
    expect(once.startsWith("Body\n\n")).toBe(true);
  });
});
