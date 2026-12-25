import { describe, expect, it } from "vitest";

import { isTestFile, parseDoneRules, weakenedTests } from "./rules";

describe("definition of done", () => {
  it("keeps only usable rules", () => {
    expect(parseDoneRules({ tests: true, files: [" ./CHANGELOG.md", "", 3], commands: "x", compare: "yes" }))
      .toEqual({ tests: true, files: ["CHANGELOG.md"] });
  });

  it("knows test files", () => {
    for (const path of ["src/a.test.ts", "tests/b.py", "pkg/c_test.go", "app/UserTest.php", "test_d.py"]) {
      expect(isTestFile(path), path).toBe(true);
    }
    for (const path of ["src/a.ts", "src/latest.ts", "src/contest.py", "package.json"]) {
      expect(isTestFile(path), path).toBe(false);
    }
  });

  it("finds deleted and skipped tests, but not skips in other code", () => {
    const patch = "+++ b/a.test.ts\n+it.skip('x', () => {})\n+++ b/query.ts\n+rows.skip(2)";
    expect(weakenedTests(["b.test.ts", "old.ts"], patch)).toEqual([
      "The test file b.test.ts was deleted.",
      "A test in a.test.ts is now skipped or narrowed to a few.",
    ]);
  });
});
