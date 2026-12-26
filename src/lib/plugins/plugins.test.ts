import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import type { Workspace } from "@/lib/runs/tools";

import { installPlugin, listPlugins, manifestUrl, openPlugins, setPluginEnabled } from "./index";
import { parseManifest } from "./rules";

const manifest = (name: string, extra: object = {}) => JSON.stringify({
  name, version: "1.0.0", description: "d",
  tools: [{ name: "count", description: "Count.", command: "wc -l" }],
  skills: [{ name: "style", description: "s", body: "b" }],
  buttons: [{ label: "Lint", command: "npm run lint" }],
  ...extra,
});

let db: Db, projectId: string;

beforeAll(async () => {
  const pglite = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(pglite, { migrationsFolder: "drizzle" });
  db = pglite as unknown as Db;
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "a" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" })
    .returning();
  projectId = project.id;
});

describe("parseManifest", () => {
  it("refuses what it does not understand", () => {
    expect(() => parseManifest("{")).toThrow("not a JSON file");
    expect(() => parseManifest(manifest("p", { server: "index.js" }))).toThrow('unknown field "server"');
    expect(() => parseManifest(manifest("p", { buttons: [{ label: "x", command: "a", prompt: "b" }] }))).toThrow("either");
    expect(() => parseManifest(manifest("p", { agents: [{ name: "builder", description: "d", instructions: "i", tools: ["read"] }] })))
      .toThrow("agent name");
  });
});

describe("manifestUrl", () => {
  it("finds the file in a GitHub repository", () => {
    expect(manifestUrl("https://github.com/o/r")).toBe("https://raw.githubusercontent.com/o/r/HEAD/plenum-plugin.json");
    expect(manifestUrl("https://github.com/o/r/blob/v1/a.json")).toBe("https://raw.githubusercontent.com/o/r/v1/a.json");
    expect(() => manifestUrl("http://example.com/a.json")).toThrow("https://");
  });
});

describe("installed plugins", () => {
  it("replaces by name, and runs tools in the sandbox with the input in the environment", async () => {
    await installPlugin(db, projectId, manifest("p"), null);
    await installPlugin(db, projectId, manifest("p", { version: "2.0.0" }), null);
    expect((await listPlugins(db, projectId)).map((p) => p.manifest.version)).toEqual(["2.0.0"]);

    const run = await openPlugins(db, projectId);
    expect(Object.keys(run.tools("builder", "implement"))).toEqual(["plugin_p__count"]);
    expect(run.tools("scout", "implement")).toEqual({});
    expect(run.tools("reviewer", "debug")).toEqual({});

    const calls: unknown[] = [];
    const sandbox = {
      exec: async (_: string, command: string[], options: { env?: string[] }) => {
        calls.push([command, options.env]);
        return { exitCode: 0, stdout: "key=hunter2", stderr: "", timedOut: false };
      },
    } as unknown as Workspace;
    const output = await run.call("plugin_p__count", { path: "$(rm -rf /)" }, {
      sandbox, checkout: projectId, signal: new AbortController().signal,
      scrub: (text) => text.replace("hunter2", "***"),
    });
    expect(output).toBe("key=***");
    expect(calls).toEqual([[["sh", "-c", "wc -l"], ['PLUGIN_INPUT={"path":"$(rm -rf /)"}']]]);
  });

  it("adds nothing when turned off", async () => {
    const [{ id }] = await listPlugins(db, projectId);
    await setPluginEnabled(db, projectId, id, false);
    const run = await openPlugins(db, projectId);
    expect([run.skills, run.agents, run.names("implement")]).toEqual([[], [], []]);
  });
});
