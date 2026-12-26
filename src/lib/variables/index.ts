/** A project's environment variables and secrets, stored encrypted. Server only. */
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projectVariables } from "@/db/schema";
import { sharedVariables } from "@/lib/account-rules";
import { decrypt, encrypt } from "@/lib/crypto";

import { entryError, MAX_VARIABLES, type Entry } from "./rules";
import { scrubber } from "./scrub";
import { msg } from "@/lib/i18n";

const purpose = (projectId: string, name: string) => `variable:${projectId}:${name}`;

export class VariableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VariableError";
  }
}

async function load(db: Db, projectId: string) {
  const rows = await db.select().from(projectVariables)
    .where(eq(projectVariables.projectId, projectId)).orderBy(asc(projectVariables.name));
  return rows.map(({ name, value, secret }) => ({ name, secret, value: decrypt(value, purpose(projectId, name)) }));
}

/** Safe to show: secret values are left out. */
export async function listVariables(db: Db, projectId: string) {
  return (await load(db, projectId)).map((v) => ({ ...v, value: v.secret ? null : v.value }));
}

export type Variable = Awaited<ReturnType<typeof listVariables>>[number];

/** Adds or replaces by name. Nothing is saved if any entry is invalid. */
export async function saveVariables(db: Db, projectId: string, entries: Entry[]) {
  for (const entry of entries) {
    const error = entryError(entry);
    if (error) throw new VariableError(error);
  }
  const existing = await db.select({ name: projectVariables.name }).from(projectVariables)
    .where(eq(projectVariables.projectId, projectId));
  if (new Set([...existing, ...entries].map((v) => v.name)).size > MAX_VARIABLES) {
    throw new VariableError(msg(`A project can have ${MAX_VARIABLES} variables.`));
  }
  await db.transaction(async (tx) => {
    for (const { name, value, secret } of entries) {
      const stored = { value: encrypt(value, purpose(projectId, name)), secret };
      await tx.insert(projectVariables).values({ projectId, name, ...stored })
        .onConflictDoUpdate({ target: [projectVariables.projectId, projectVariables.name], set: stored });
    }
  });
}

export async function deleteVariable(db: Db, projectId: string, name: string) {
  await db.delete(projectVariables)
    .where(and(eq(projectVariables.projectId, projectId), eq(projectVariables.name, name)));
}

/** What a run needs: the environment for its commands, and how to keep secrets out of model input. */
export async function projectEnv(db: Db, projectId: string) {
  const own = await load(db, projectId);
  const names = new Set(own.map((v) => v.name));
  const variables = [...own, ...(await sharedVariables(db, projectId)).filter((v) => !names.has(v.name))];
  return {
    env: variables.map((v) => `${v.name}=${v.value}`),
    names: variables.map((v) => v.name),
    scrub: scrubber(variables.filter((v) => v.secret)),
  };
}

export type ProjectEnv = Awaited<ReturnType<typeof projectEnv>>;
