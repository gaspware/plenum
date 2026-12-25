import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "vitest";

import { LIST_OUTPUTS } from "./outputs";

it("lists build folders, and only finished files of target", () => {
  const root = mkdtempSync(join(tmpdir(), "outputs-"));
  try {
    for (const file of [
      "dist/app.js", "apps/web/build/index.html", "target/release/tool", "target/release/deps/x.o",
      "target/release/tool.d", "bin/console", "node_modules/a/dist/no.js", "src/main.rs",
    ]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "x");
    }
    const { files } = JSON.parse(execFileSync("node", ["-e", LIST_OUTPUTS, root, "500"]).toString());
    expect(files.map((f: { path: string }) => f.path).sort()).toEqual(
      ["apps/web/build/index.html", "dist/app.js", "target/release/tool"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
