/** The user's own helpers. */
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { customAgents } from "@/db/schema";
import { parseBackups } from "@/lib/agents/settings-form";

import { AGENT_TOOLS, MAX_AGENT_DESCRIPTION, MAX_AGENT_INSTRUCTIONS, MAX_AGENTS, validName, type CustomAgent } from "./rules";

export async function listCustomAgents(db: Db, userId: string): Promise<(CustomAgent & { id: string })[]> {
  return db.select().from(customAgents).where(eq(customAgents.userId, userId)).orderBy(asc(customAgents.name));
}

/** Saving under a name that exists replaces that agent. False when something does not fit. */
export async function saveCustomAgent(db: Db, userId: string, form: FormData) {
  const field = (name: string) => String(form.get(name) ?? "").replaceAll("\r\n", "\n").trim();
  const name = field("name").toLowerCase();
  const description = field("description");
  const instructions = field("instructions");
  const model = field("model");
  const targets = model ? parseBackups(model) : [];
  const tools = AGENT_TOOLS.filter((tool) => form.getAll("tools").includes(tool));
  if (
    !validName(name) || !description || description.length > MAX_AGENT_DESCRIPTION || !instructions ||
    instructions.length > MAX_AGENT_INSTRUCTIONS || !tools.length || !targets || targets.length > 1
  ) return false;
  const existing = await listCustomAgents(db, userId);
  if (existing.length >= MAX_AGENTS && !existing.some((a) => a.name === name)) return false;
  const values = { description, instructions, model: targets[0] ?? null, tools };
  await db.insert(customAgents).values({ userId, name, ...values })
    .onConflictDoUpdate({ target: [customAgents.userId, customAgents.name], set: values });
  return true;
}

export async function deleteCustomAgent(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await db.delete(customAgents).where(and(eq(customAgents.userId, userId), eq(customAgents.id, id)));
}
