import { describe, expect, it, vi } from "vitest";

import { ConflictError, fileVersion, Sandboxes } from "@/sandbox";

import { listFiles, openFile } from ".";

const id = "00000000-0000-4000-8000-000000000000";
const result = (stdout: string) => ({
  exitCode: 0, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), truncated: false, timedOut: false,
});
const reading = (data: Buffer) => ({ exec: vi.fn(), readFile: async () => data });

describe("file browser", () => {
  it("lists files without deleted and dependency paths", async () => {
    const stdout = "H a.ts\0H gone.ts\0R gone.ts\0? src/new.ts\0? node_modules/x/index.js\0? a/__pycache__/b.pyc\0";
    const exec = vi.fn(async (_id: string, command: string[]) =>
      result(command[0] === "git" ? stdout : "./empty\0./node_modules/x\0"));
    const listing = await listFiles({ exec, readFile: vi.fn() }, id);
    expect(listing).toMatchObject({ paths: ["a.ts", "src/new.ts"], folders: ["empty"] });
  });

  it("opens text and gives notices for binary and large files", async () => {
    const text = Buffer.from("\uFEFFhi\r\n");
    expect(await openFile(reading(text), id, "a")).toEqual({ content: "\uFEFFhi\r\n", version: fileVersion(text) });
    expect(await openFile(reading(Buffer.from([1, 0])), id, "a")).toHaveProperty("notice");
    expect(await openFile(reading(Buffer.from([0xff])), id, "a")).toHaveProperty("notice");
    const large = { exec: vi.fn(), readFile: async () => Promise.reject(new Error("File is too large")) };
    expect(await openFile(large, id, "a")).toHaveProperty("notice");
  });

  it("refuses a save over newer content", async () => {
    const sandbox = new Sandboxes({ dockerHost: "http://docker.invalid" } as never);
    vi.spyOn(sandbox, "readFile").mockResolvedValue(Buffer.from("newer"));
    const exec = vi.spyOn(sandbox, "exec").mockResolvedValue(result(""));
    await expect(sandbox.writeFile(id, "a", "mine", fileVersion(Buffer.from("old")))).rejects.toThrow(ConflictError);
    expect(exec).not.toHaveBeenCalled();
    await sandbox.writeFile(id, "a", "mine", fileVersion(Buffer.from("newer")));
    expect(exec).toHaveBeenCalledOnce();
  });
});
