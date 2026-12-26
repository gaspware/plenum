/** Which model takes a simple task when the project lets Plenum choose. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import { hasLocalModel } from "@/lib/local/relay";
import { isLocalProvider } from "@/lib/local/shared";
import { scorecard } from "@/lib/scorecard";

import { getCredential } from "./keys";
import type { Target } from "./models";

/** Fewer runs than this say too little about a model. */
const MIN_RUNS = 3;

/**
 * The first allowed model that can be called and whose changes are not mostly thrown away.
 * Undefined when the project has not turned this on, or none qualifies.
 */
export async function cheapModel(db: Db, projectId: string, userId: string): Promise<Target | undefined> {
  const [project] = await db.select({ on: projects.autoModels, models: projects.cheapModels })
    .from(projects).where(eq(projects.id, projectId));
  if (!project?.on || !project.models.length) return undefined;
  const scores = await scorecard(db, userId);
  for (const { provider, model } of project.models) {
    const score = scores.find((s) => s.model === `${provider}/${model}`);
    if (score && score.runs >= MIN_RUNS && score.kept * 2 < score.runs) continue;
    if (isLocalProvider(provider) && !hasLocalModel(userId, provider, model)) continue;
    if (await getCredential(db, userId, provider)) return { provider, model };
  }
  return undefined;
}
