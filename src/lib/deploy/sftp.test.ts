import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveHost } from "./sftp";
import { excluded, parseFiles, SEND_FILES } from "./sftp-files";

const send = (root: string, folder: string, exclude = "") =>
  parseFiles(execFileSync("node", ["-e", SEND_FILES, root, folder, JSON.stringify(excluded(exclude)), "10", "1000"]));

describe("SFTP upload", () => {
  const root = mkdtempSync(join(tmpdir(), "sftp-"));
  mkdirSync(join(root, "site/tests"), { recursive: true });
  for (const name of [".env", ".htaccess", "index.php", "tests/a.php"]) writeFileSync(join(root, "site", name), name);
  symlinkSync("/etc/passwd", join(root, "site/link"));
  symlinkSync("/etc", join(root, "out"));

  it("leaves out hidden files, links and excluded paths", () => {
    expect(send(root, "site", "tests/").map((f) => [f.path, f.content.toString()]))
      .toEqual([[".htaccess", ".htaccess"], ["index.php", "index.php"]]);
  });

  it("does not leave the workspace", () => {
    expect(() => send(root, "out")).toThrow("leaves the workspace");
    expect(() => parseFiles(Buffer.from('{"p":"../x","n":0}\n{"done":true}\n'))).toThrow();
    expect(() => parseFiles(Buffer.from('{"p":"a","n":0}\n'))).toThrow();
  });

  it("refuses private addresses", async () => {
    await expect(resolveHost("127.0.0.1", 22)).rejects.toThrow("private address");
    await expect(resolveHost("::1", 22)).rejects.toThrow("private address");
  });
});
