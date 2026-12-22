import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { PRUNE } from "./disk";

it("prunes ignored build folders and keeps everything else", () => {
  const root = mkdtempSync(path.join(tmpdir(), "prune-"));
  const put = (file: string, content = "x") => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };
  execFileSync("git", ["init", "-q"], { cwd: root });
  put(".gitignore", "node_modules/\n.env\ndist/\n");
  put("a b/node_modules/pkg/index.js");
  put("dist/out.js");
  put(".env");
  put("build/keep.sh");
  put("src/new.ts");
  execFileSync("sh", ["-c", PRUNE], { cwd: root });
  const left = (file: string) => existsSync(path.join(root, file));
  expect(["a b/node_modules", "dist"].map(left)).toEqual([false, false]);
  // `build` is not ignored here, so it is the user's own.
  expect([".env", "build/keep.sh", "src/new.ts"].map(left)).toEqual([true, true, true]);
  rmSync(root, { recursive: true });
});
