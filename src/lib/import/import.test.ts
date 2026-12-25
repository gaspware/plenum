import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importFiles, type ImportSandbox } from ".";
import { isImportPath, isSecret } from "./rules";
import { collect, isSecret as cliIsSecret } from "../../../public/plenum.mjs";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "import-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the commands in a real repository. */
function fakeSandbox(): ImportSandbox {
  return {
    ensure: async () => {},
    exec: async (_id, [command, ...args], options) => ({
      exitCode: 0, stderr: Buffer.alloc(0), truncated: false, timedOut: false,
      stdout: execFileSync(command, args, { cwd: dir, input: options?.stdin }),
    }),
    writeFile: async (_id, file, content) => {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    },
  };
}

const file = (path: string, content = "x") => ({ path, content: Buffer.from(content) });
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir }).toString();

const NAMES = [".env", "api/.env.local", "a.pem", "keys/id_ed25519", "wp-config.php", ".ssh/config", "secrets.yml",
  ".env.example", "src/env.ts", "README.md", "monkey.js"];

describe("import", () => {
  it("guesses secrets the same way in the server and the client", () => {
    const secret = NAMES.filter((name) => isSecret(name));
    expect(secret).toEqual(NAMES.slice(0, 7));
    expect(NAMES.filter((name) => cliIsSecret(name))).toEqual(secret);
    expect(isSecret("notes.txt", "-----BEGIN RSA PRIVATE KEY-----")).toBe(true);
  });

  it("refuses paths that leave the folder or touch .git", () => {
    for (const bad of ["", "/etc/passwd", "../x", "a/../b", ".git/config", "a/.GIT/x", "a\\b", "a\nb"]) {
      expect(isImportPath(bad), bad).toBe(false);
    }
    expect(isImportPath("src/.github/a b.yml")).toBe(true);
  });

  it("leaves secrets out unless asked, and then hides them from git", async () => {
    git("init", "--quiet");
    appendFileSync(path.join(dir, ".git/info/exclude"), "no-newline");
    const files = [file("a.ts"), file("sub [1]/.env", "KEY=1")];
    const skipped = await importFiles(fakeSandbox(), "w", files, false);
    expect(skipped).toMatchObject({ written: ["a.ts"], secrets: ["sub [1]/.env"], hidden: [] });

    const included = await importFiles(fakeSandbox(), "w", files, true);
    expect(included.hidden).toEqual(["sub [1]/.env"]);
    git("add", "-A");
    expect(git("ls-files").trim()).toBe("a.ts");
  });

  it("does not overwrite a secret that git already tracks", async () => {
    git("init", "--quiet");
    writeFileSync(path.join(dir, ".env"), "OLD=1");
    git("add", ".env");
    const result = await importFiles(fakeSandbox(), "w", [file(".env", "NEW=1")], true);
    expect(result).toMatchObject({ secrets: [".env"], hidden: [] });
  });

  it("reads a folder without following links or uploading secrets", async () => {
    writeFileSync(path.join(dir, "a.ts"), "x");
    writeFileSync(path.join(dir, ".env"), "KEY=1");
    mkdirSync(path.join(dir, "node_modules"));
    writeFileSync(path.join(dir, "node_modules/b.js"), "x");
    symlinkSync("/etc", path.join(dir, "link"));
    const found = await collect(dir, false);
    expect(found.files.map((f: { path: string }) => f.path)).toEqual(["a.ts"]);
    expect(found).toMatchObject({ secrets: [".env"], links: ["link"] });
  });
});
