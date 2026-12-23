import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { savedPrompts } from "@/db/schema";

import { isCommand } from "@/lib/commands";

import { MAX_PROMPTS, MAX_TEXT, promptName } from "./rules";

export const listPrompts = (db: Db, userId: string) =>
  db.select({ id: savedPrompts.id, name: savedPrompts.name, text: savedPrompts.text }).from(savedPrompts)
    .where(eq(savedPrompts.userId, userId)).orderBy(asc(savedPrompts.name));

/** Saving under a name that exists replaces its text. False when the input or the count does not fit. */
export async function savePrompt(db: Db, userId: string, name: string, text: string) {
  const values = { userId, name: promptName(name), text: text.trim() };
  if (!values.name || isCommand(values.name) || !values.text || values.text.length > MAX_TEXT) return false;
  const existing = await listPrompts(db, userId);
  if (existing.length >= MAX_PROMPTS && !existing.some((p) => p.name === values.name)) return false;
  await db.insert(savedPrompts).values(values)
    .onConflictDoUpdate({ target: [savedPrompts.userId, savedPrompts.name], set: { text: values.text } });
  return true;
}

export async function deletePrompt(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await db.delete(savedPrompts).where(and(eq(savedPrompts.userId, userId), eq(savedPrompts.id, id)));
}
