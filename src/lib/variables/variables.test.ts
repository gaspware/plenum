import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { runTool, type Workspace } from "@/lib/runs/tools";

import { deleteVariable, listVariables, projectEnv, saveVariables } from "./index";
import { entryError, looksSecret, parseEnv } from "./rules";
import { scrubber, scrubDeep } from "./scrub";

describe("parseEnv", () => {
  it("reads comments, export, quotes and multi-line values", () => {
    const text = '# c\nexport A=1 # note\nB="x\\ny"\nC=\'# kept\'\nD="-----BEGIN\r\nabc\r\n-----END"\nE=\nF=a#b';
    expect(parseEnv(text)).toEqual([
      { name: "A", value: "1" }, { name: "B", value: "x\ny" }, { name: "C", value: "# kept" },
      { name: "D", value: "-----BEGIN\nabc\n-----END" }, { name: "E", value: "" }, { name: "F", value: "a#b" },
    ]);
  });
});

it("guesses which imported values are secrets", () => {
  expect(looksSecret({ name: "NODE_ENV", value: "development" })).toBe(false);
  expect(looksSecret({ name: "API_KEY", value: "abcdef123" })).toBe(true);
  expect(looksSecret({ name: "DATABASE_URL", value: "postgres://a:b@db/x" })).toBe(true);
});

it("rejects bad names, reserved names and short secrets", () => {
  for (const entry of [
    { name: "1A", value: "", secret: false }, { name: "PATH", value: "/x", secret: false },
    { name: "A", value: "abc", secret: true },
  ]) expect(entryError(entry)).toBeTruthy();
});

it("removes plain, encoded and single lines of secrets", () => {
  const scrub = scrubber([{ name: "K", value: "p@ss word!$&" }, { name: "PEM", value: "-----BEGIN\nAAAABBBBCCCCDDDD\n-----END" }]);
  for (const form of ["p@ss word!$&", encodeURIComponent("p@ss word!$&"), Buffer.from("p@ss word!$&").toString("base64")]) {
    expect(scrub(`<${form}>`)).toContain("<[secret K]");
  }
  expect(scrub("AAAABBBBCCCCDDDD")).toBe("[secret PEM]");
  const clean = { a: ["x"] };
  expect(scrubDeep(clean, scrub)).toBe(clean);
});

describe("stored variables", () => {
  let db: Db, projectId: string;
  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY = "test-key-that-is-long-enough-0123456789";
    const pg = drizzle(new PGlite(), { schema, casing: "snake_case" });
    await migrate(pg, { migrationsFolder: "drizzle" });
    db = pg as unknown as Db;
    const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
    [{ id: projectId }] = await db.insert(schema.projects)
      .values({ userId: user.id, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  });

  it("encrypts, hides secrets, replaces and deletes", async () => {
    await saveVariables(db, projectId, [{ name: "TOKEN", value: "hunter2hunter2", secret: true }]);
    await saveVariables(db, projectId, [{ name: "MODE", value: "test", secret: false }]);
    expect(JSON.stringify(await db.select().from(schema.projectVariables))).not.toContain("hunter2");
    expect(await listVariables(db, projectId)).toEqual([
      { name: "MODE", secret: false, value: "test" }, { name: "TOKEN", secret: true, value: null },
    ]);
    const { env, scrub } = await projectEnv(db, projectId);
    expect(env).toEqual(["MODE=test", "TOKEN=hunter2hunter2"]);
    expect(scrub("test hunter2hunter2")).toBe("test [secret TOKEN]");
    await deleteVariable(db, projectId, "TOKEN");
    expect((await projectEnv(db, projectId)).env).toEqual(["MODE=test"]);
  });

  it("gives shell commands the environment and scrubs their output", async () => {
    let passed: string[] | undefined;
    const sandbox = {
      exec: async (_: string, __: string[], options: { env?: string[] }) => {
        passed = options.env;
        return { exitCode: 0, stdout: "key=s3cretvalue", stderr: "", timedOut: false };
      },
    } as unknown as Workspace;
    const secrets = { env: ["K=s3cretvalue"], scrub: scrubber([{ name: "K", value: "s3cretvalue" }]) };
    const output = await runTool(sandbox, projectId, "shell", { command: "env" }, new AbortController().signal, secrets);
    expect(passed).toEqual(secrets.env);
    expect(output).toBe("key=[secret K]");
  });
});
