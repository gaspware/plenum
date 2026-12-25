import { expect, it } from "vitest";

import { scanFiles } from "./scan";

const file = (path: string, ...lines: string[]) =>
  ({ path, additions: lines.length, patch: ["@@ -0,0 +1 @@", ...lines.map((l) => `+${l}`)].join("\n") });

it("finds keys, weak code and risky packages in added lines only", () => {
  const { findings, unscanned } = scanFiles([
    file("a.ts", "const ok = 1;", "eval(input)", "redis.eval(script)", "db.query(`select ${id}`)", "el.innerHTML = ''"),
    file("a.test.ts", "eval(input)"),
    file("b.py", "run(cmd, shell=True)"),
    file("c.php", "echo $_GET['q'];"),
    file("package.json", '"postinstall": "node x.js",', '"left": "github:a/b"'),
    file("key.env", `KEY=AKIA${"A".repeat(16)}`),
    { path: "d.ts", additions: 0, patch: "@@ -1 +0,0 @@\n-eval(x)" },
    { path: "package-lock.json", additions: 9000, patch: "" },
  ]);
  expect(findings).toEqual([
    "AWS access key in key.env:1",
    "eval of code in a.ts:2",
    "database query built from text in a.ts:4",
    "shell command built from text in b.py:1",
    "request data printed unescaped in c.php:1",
    "install script in package.json:1",
    "package from outside the registry in package.json:2",
  ]);
  expect(unscanned).toEqual(["package-lock.json"]);
});

it("says so when there may be more files than the forge sent", () => {
  const files = Array.from({ length: 100 }, (_, i) => ({ path: `${i}.md`, patch: "@@ -0,0 +1 @@\n+a", additions: 1 }));
  expect(scanFiles(files).findings).toEqual(["only the first 100 files were scanned"]);
});
