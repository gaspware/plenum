import type { Db } from "@/db";
import { getUserToken } from "@/lib/auth/tokens";
import { withForge } from "@/lib/forges";
import { isOtherForge } from "@/lib/forges/config";
import { github } from "@/lib/github";
import { releaseForge } from "@/lib/release/forges";
import { latestTag } from "@/lib/release/rules";

/** The highest version tag, or null when there is none or the forge cannot be asked. */
export async function latestRelease(db: Db, userId: string, project: { forge: string; repository: string }) {
  const ask = async () => {
    const other = isOtherForge(project.forge) ? project.forge : undefined;
    const client = other ? withForge({ db, github }, project.forge, userId).github : github;
    const token = await getUserToken(db, userId, client);
    return latestTag(await releaseForge(project.forge, { token, repository: project.repository }).tags());
  };
  // The page doesn't wait long for a slow forge.
  const late = new Promise<null>((resolve) => setTimeout(resolve, 5_000, null).unref());
  return Promise.race([ask().catch(() => null), late]);
}
