import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { agentSettings } from "@/db/schema";

import { isLocalProvider } from "@/lib/local/shared";

import { providerModels } from "./discovery";
import { getCredential, keySources } from "./keys";
import { DEFAULT_MODELS, DEFAULT_NAMES, EFFORTS, isProvider, PROVIDERS, SLOTS, type Slot, type Target } from "./models";

export type AgentSlot = Target & { slot: Slot; name: string };

/** All four slots. Unsaved ones default to the first provider that has a key. */
export async function getAgentSlots(db: Db, projectId: string, userId: string): Promise<AgentSlot[]> {
  const rows = await db.select().from(agentSettings).where(eq(agentSettings.projectId, projectId));
  const sources = await keySources(db, userId);
  const fallback = PROVIDERS.find((p) => sources[p]) ?? "anthropic";
  // An endpoint has no known model names, so its first one is the default.
  let first = "";
  if ((fallback === "openai-compatible" || isLocalProvider(fallback)) && rows.length < SLOTS.length) {
    const credential = (await getCredential(db, userId, fallback))!;
    first = credential.models?.[0] ?? "";
    if (!first) {
      const found = await providerModels(fallback, credential);
      if (found.ok) first = found.models[0];
    }
  }
  return SLOTS.map((slot) => {
    const row = rows.find((r) => r.slot === slot);
    return row && isProvider(row.provider)
      ? {
          slot, name: row.name, provider: row.provider, model: row.model,
          effort: EFFORTS.find((e) => e === row.effort) ?? null, fast: row.fast,
        }
      : { slot, name: DEFAULT_NAMES[slot], provider: fallback, model: DEFAULT_MODELS[fallback][slot] || first };
  });
}

export async function saveAgentSlot(db: Db, projectId: string, agent: AgentSlot) {
  const { slot, name, provider, model, effort = null, fast = false } = agent;
  const set = { name, provider, model, effort, fast };
  await db.insert(agentSettings).values({ projectId, slot, ...set })
    .onConflictDoUpdate({ target: [agentSettings.projectId, agentSettings.slot], set });
}
