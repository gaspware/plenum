import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { agentSettings } from "@/db/schema";

import { keySources } from "./keys";
import { DEFAULT_MODELS, DEFAULT_NAMES, isProvider, PROVIDERS, SLOTS, type Slot, type Target } from "./models";

export type AgentSlot = Target & { slot: Slot; name: string };

/** All four slots. Unsaved ones default to the first provider that has a key. */
export async function getAgentSlots(db: Db, projectId: string, userId: string): Promise<AgentSlot[]> {
  const rows = await db.select().from(agentSettings).where(eq(agentSettings.projectId, projectId));
  const sources = await keySources(db, userId);
  const fallback = PROVIDERS.find((p) => sources[p]) ?? "anthropic";
  return SLOTS.map((slot) => {
    const row = rows.find((r) => r.slot === slot);
    return row && isProvider(row.provider)
      ? { slot, name: row.name, provider: row.provider, model: row.model }
      : { slot, name: DEFAULT_NAMES[slot], provider: fallback, model: DEFAULT_MODELS[fallback][slot] };
  });
}

export async function saveAgentSlot(db: Db, projectId: string, { slot, name, provider, model }: AgentSlot) {
  await db.insert(agentSettings).values({ projectId, slot, name, provider, model })
    .onConflictDoUpdate({ target: [agentSettings.projectId, agentSettings.slot], set: { name, provider, model } });
}
