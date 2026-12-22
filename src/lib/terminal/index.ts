/** The project test command. Interactive terminals are in sessions.ts. */
import { and, eq, isNull } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import type { Workspace } from "@/lib/runs/tools";

const PYTHON = ["pytest.ini", "pyproject.toml", "setup.py", "tox.ini", "requirements.txt"];

/** A test command that fits the files at the repository root, or null. */
async function suggestTestCommand(sandbox: Workspace, projectId: string) {
  const listing = await sandbox.exec(projectId, ["ls", "-A"]);
  const files = new Set(listing.stdout.toString().split("\n"));
  if (files.has("package.json")) {
    try {
      const manifest = JSON.parse((await sandbox.readFile(projectId, "package.json")).toString());
      if (manifest?.scripts?.test) return "npm test";
    } catch {
      // An unreadable manifest suggests nothing; try the other kinds.
    }
  }
  if (files.has("go.mod")) return "go test ./...";
  if (files.has("Cargo.toml")) return "cargo test";
  if (PYTHON.some((file) => files.has(file))) return "pytest";
  return null;
}

/** The stored test command. While there is none, suggests one and stores it. */
export async function openTestCommand(db: Db, sandbox: Workspace, project: { id: string; workspace?: string; testCommand: string | null }) {
  if (project.testCommand) return project.testCommand;
  const checkout = project.workspace ?? project.id;
  await sandbox.ensure(checkout);
  const suggestion = await suggestTestCommand(sandbox, checkout);
  if (suggestion) {
    // Never overwrite a command saved while we were looking.
    await db.update(projects).set({ testCommand: suggestion })
      .where(and(eq(projects.id, project.id), isNull(projects.testCommand)));
  }
  return suggestion;
}
