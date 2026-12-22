import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { replaceInFiles, searchFiles, searchOptions } from "@/lib/files/search";

import { Sandboxes } from "./index";

const project = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

/** Needs Docker and the sandbox image; CI's compose job sets SANDBOX_IT. */
describe.runIf(process.env.SANDBOX_IT)("search and replace", () => {
  const sandboxes = new Sandboxes();
  const read = async (path: string) => (await sandboxes.readFile(project, path)).toString();
  const search = (body: object) => searchFiles(sandboxes, project, searchOptions(body)!);

  beforeAll(async () => {
    await sandboxes.ensure(project);
    await sandboxes.writeFile(project, "crlf.txt", "\uFEFFold $1\r\nold\r\n");
    await sandboxes.writeFile(project, "sub dir/no-newline.txt", "é old = older");
    await sandboxes.writeFile(project, "node_modules/x.txt", "old");
  }, 60_000);
  afterAll(() => sandboxes.remove(project), 60_000);

  it("replaces literally and keeps the byte order mark and line endings", async () => {
    const found = await search({ query: "old", wholeWord: true });
    expect(found.files.map((f) => [f.path, f.matches.length])).toEqual([["crlf.txt", 2], ["sub dir/no-newline.txt", 1]]);
    const done = await replaceInFiles(sandboxes, project, searchOptions({ query: "old", wholeWord: true })!, "$new", found.files);
    expect(done.failed).toEqual([]);
    expect(await read("crlf.txt")).toBe("\uFEFF$new $1\r\n$new\r\n");
    expect(await read("sub dir/no-newline.txt")).toBe("é $new = older");
  }, 30_000);

  it("uses capture groups with a regular expression", async () => {
    const options = searchOptions({ query: "(old)er", regex: true })!;
    const found = await searchFiles(sandboxes, project, options);
    await replaceInFiles(sandboxes, project, options, "${1}est", found.files);
    expect(await read("sub dir/no-newline.txt")).toBe("é $new = oldest");
  }, 30_000);
});
