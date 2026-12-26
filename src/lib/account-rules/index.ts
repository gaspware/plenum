/**
 * Instructions and variables shared by all of a user's projects. Skills are already per account.
 * A project's own variable wins over a shared one of the same name. Server only.
 */
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { accountInstructions, accountVariables, projectMembers, projects } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { entryError, MAX_VARIABLES, type Entry } from "@/lib/variables/rules";
import { msg } from "@/lib/i18n";

export const MAX_ACCOUNT_INSTRUCTIONS = 8_000;

const purpose = (userId: string, name: string) => `account-variable:${userId}:${name}`;

export class AccountRuleError extends Error {}

export async function getInstructions(db: Db, userId: string) {
  const [row] = await db.select().from(accountInstructions).where(eq(accountInstructions.userId, userId));
  return row?.content ?? "";
}

export async function saveInstructions(db: Db, userId: string, text: string) {
  const content = text.replaceAll("\r\n", "\n").trim();
  if (content.length > MAX_ACCOUNT_INSTRUCTIONS) {
    throw new AccountRuleError(msg(`Keep the instructions under ${MAX_ACCOUNT_INSTRUCTIONS} characters.`));
  }
  if (!content) await db.delete(accountInstructions).where(eq(accountInstructions.userId, userId));
  else {
    await db.insert(accountInstructions).values({ userId, content })
      .onConflictDoUpdate({ target: accountInstructions.userId, set: { content } });
  }
}

/** The prompt section, or nothing. */
export async function accountRules(db: Db, userId: string) {
  const content = await getInstructions(db, userId);
  return content ? `The user's instructions for all their projects:\n${content}` : undefined;
}

const rows = (db: Db, userId: string) =>
  db.select().from(accountVariables).where(eq(accountVariables.userId, userId)).orderBy(asc(accountVariables.name));

/** Safe to show: secret values are left out. */
export async function listShared(db: Db, userId: string) {
  return (await rows(db, userId)).map(({ name, value, secret }) =>
    ({ name, secret, value: secret ? null : decrypt(value, purpose(userId, name)) }));
}

export async function saveShared(db: Db, userId: string, entry: Entry) {
  const error = entryError(entry);
  if (error) throw new AccountRuleError(error);
  const names = new Set((await rows(db, userId)).map((v) => v.name)).add(entry.name);
  if (names.size > MAX_VARIABLES) throw new AccountRuleError(msg(`You can share ${MAX_VARIABLES} variables.`));
  const stored = { value: encrypt(entry.value, purpose(userId, entry.name)), secret: entry.secret };
  await db.insert(accountVariables).values({ userId, name: entry.name, ...stored })
    .onConflictDoUpdate({ target: [accountVariables.userId, accountVariables.name], set: stored });
}

export async function deleteShared(db: Db, userId: string, name: string) {
  await db.delete(accountVariables).where(and(eq(accountVariables.userId, userId), eq(accountVariables.name, name)));
}

/**
 * The shared variables a project gets. Someone who can edit a project can read its environment, so
 * shared secrets stay out of projects that others can edit.
 */
export async function sharedVariables(db: Db, projectId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return [];
  const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId));
  if (!project) return [];
  const all = await rows(db, project.userId);
  if (!all.length) return [];
  const [editor] = await db.select({ userId: projectMembers.userId }).from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.role, "editor"))).limit(1);
  return all.filter((v) => !editor || !v.secret)
    .map(({ name, value, secret }) => ({ name, secret, value: decrypt(value, purpose(project.userId, name)) }));
}
