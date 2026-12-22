import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ask, stopLanguageServer, type Question } from "@/lib/lsp/server";

import { Sandboxes } from "./index";

const project = "a3bb189e-8bf9-4888-9912-ace4e6543002";
const page = 'import { total } from "./total";\n\nexport const x: string = total(1);\n';

/** Needs Docker and the sandbox image; CI's compose job sets SANDBOX_IT. */
describe.runIf(process.env.SANDBOX_IT)("TypeScript code intelligence", () => {
  const sandboxes = new Sandboxes();
  const question = (more: Partial<Question>) =>
    ask(sandboxes, project, { kind: "hover", path: "src/page.ts", text: page, position: { line: 2, character: 27 }, ...more });
  const running = async () =>
    (await sandboxes.exec(project, ["sh", "-c", "cat /proc/[0-9]*/cmdline | tr '\\0' ' '; true"])).stdout.toString();

  beforeAll(async () => {
    await sandboxes.ensure(project);
    await sandboxes.writeFile(project, "tsconfig.json", '{"compilerOptions":{"strict":true},"include":["src"]}');
    await sandboxes.writeFile(project, "src/total.ts", "export function total(n: number) {\n  return n * 2;\n}\n");
    await sandboxes.writeFile(project, "src/page.ts", page);
  }, 60_000);
  afterAll(async () => {
    await stopLanguageServer();
    await sandboxes.remove(project);
  }, 60_000);

  it("answers across files, follows the disk, renames, and stops", async () => {
    expect(await question({ kind: "diagnostics" })).toMatchObject({ diagnostics: [{ severity: 1, start: { line: 2 } }] });
    expect(await question({ kind: "definition" })).toMatchObject({ locations: [{ path: "src/total.ts", line: 0 }] });
    expect(await question({})).toMatchObject({ text: expect.stringContaining("total(n: number): number") });

    await sandboxes.writeFile(project, "src/total.ts", "export function total(n: number) {\n  return String(n);\n}\n");
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(await question({})).toMatchObject({ text: expect.stringContaining("): string") });

    // Renamed where it is declared, so importers follow.
    const declaration = (await sandboxes.readFile(project, "src/total.ts")).toString();
    expect(await question({ kind: "rename", newName: "sum", path: "src/total.ts", text: declaration, position: { line: 0, character: 18 } })).toMatchObject({ renamed: expect.arrayContaining(["src/total.ts", "src/page.ts"]) });
    expect((await sandboxes.readFile(project, "src/total.ts")).toString()).toContain("function sum(");

    await stopLanguageServer();
    expect(await running()).not.toContain("--lsp");
  }, 90_000);
});
