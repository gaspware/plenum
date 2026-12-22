import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import type { Workspace } from "@/lib/runs/tools";

import { openTestCommand, runCommand } from "./index";

let db: Db;
let project: typeof schema.projects.$inferSelect;

beforeAll(async () => {
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
});

const sandbox = (stdout: string, result: { exitCode?: number; timedOut?: boolean } = {}, manifest = "{}") => ({
  ensure: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  exec: vi.fn<Workspace["exec"]>(async () => ({
    exitCode: 0, timedOut: false, truncated: false, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), ...result,
  })),
  readFile: async () => Buffer.from(manifest),
  writeFile: async () => {},
});

const stored = async () =>
  (await db.select().from(schema.projects).where(eq(schema.projects.id, project.id)))[0].testCommand;

describe("test command", () => {
  it("is suggested from the repository, stored once, and then kept", async () => {
    expect(await openTestCommand(db, sandbox("README.md\n"), project)).toBeNull();
    expect(await openTestCommand(db, sandbox("go.mod\n"), project)).toBe("go test ./...");
    expect(await stored()).toBe("go test ./...");
    const unused = sandbox("Cargo.toml\n");
    expect(await openTestCommand(db, unused, { id: project.id, testCommand: "make check" })).toBe("make check");
    expect(unused.exec).not.toHaveBeenCalled();
  });

  it("suggests npm test only when the script exists", async () => {
    const fresh = { id: project.id, testCommand: null };
    expect(await openTestCommand(db, sandbox("package.json\npytest.ini\n"), fresh)).toBe("pytest");
    const node = sandbox("package.json\n", {}, '{"scripts":{"test":"vitest"}}');
    expect(await openTestCommand(db, node, fresh)).toBe("npm test");
  });
});

describe("terminal command", () => {
  it("reports a timeout and the exit code", async () => {
    const box = sandbox("partial", { exitCode: 137, timedOut: true });
    expect(await runCommand(box, project.id, "sleep 999")).toEqual({
      output: "partial", exitCode: 137, timedOut: true,
    });
    expect(box.exec.mock.calls[0][1]).toEqual(["sh", "-c", "exec 2>&1\nsleep 999"]);
  });
});
