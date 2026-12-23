/** Picks the forge a project lives on. */
import type { Db } from "@/db";
import { getUserToken } from "@/lib/auth/tokens";
import type { GitHubClient } from "@/lib/github";
import * as githubHub from "@/lib/github-hub";

import { isOtherForge } from "./config";
import { giteaApp, giteaHub } from "./gitea";
import { gitlabApp, gitlabHub } from "./gitlab";
import { forgeClient } from "./oauth";
import type { HubApi } from "./types";

export const forgeApps = { gitlab: gitlabApp, gitea: giteaApp };

export const hubFor = (forge: string): HubApi => (forge === "gitlab" ? gitlabHub : forge === "gitea" ? giteaHub : githubHub);

/**
 * The caller's dependencies, with the client and app swapped for the forge's own.
 * A GitHub project keeps what was passed in.
 */
export function withForge<D extends { db: Db; github?: GitHubClient; app?: unknown }>(
  deps: D, forge: string | undefined, userId: string,
): D {
  if (!isOtherForge(forge)) return deps;
  const client = forgeClient(forge);
  return { ...deps, github: client, app: forgeApps[forge](() => getUserToken(deps.db, userId, client)) };
}
