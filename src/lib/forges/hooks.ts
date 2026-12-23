/** Webhooks of GitLab and Gitea repositories. GitHub's come with the app. */
import type { Db } from "@/db";
import { getUserToken } from "@/lib/auth/tokens";

import { forgeApps } from ".";
import { FORGE_NAMES, isOtherForge } from "./config";
import { forgeClient } from "./oauth";

export const webhookSecret = (forge: string) => process.env[`${forge.toUpperCase()}_WEBHOOK_SECRET`];

/**
 * Adds the hook in the background. Without it, or without the right to add one, the project works,
 * but CI results and mentions do not arrive.
 */
export function addHook(db: Db, project: { userId: string; repository: string; forge: string }) {
  const { forge, repository, userId } = project;
  if (!isOtherForge(forge)) return;
  const secret = webhookSecret(forge);
  if (!secret) return;
  const client = forgeClient(forge);
  const url = new URL(`/api/forges/${forge}/webhook`, process.env.APP_URL).href;
  void forgeApps[forge](() => getUserToken(db, userId, client)).createHook(repository, url, secret)
    .catch((e: Error) => console.error(`Could not add the ${FORGE_NAMES[forge]} webhook:`, e.message));
}
