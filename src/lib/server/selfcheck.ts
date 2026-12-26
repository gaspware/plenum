/** Checks that an update left sign-in, sandboxes, previews and GitHub working, once per build. */
import { readFile } from "node:fs/promises";
import { get } from "node:http";
import path from "node:path";
import { eq, isNotNull, and } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { users } from "@/db/schema";
import { msg } from "@/lib/i18n";
import { alertOwner } from "@/lib/alerts";
import { checkApp } from "@/lib/github-app";
import { PREVIEW_PORT, previewConfig } from "@/lib/preview/config";
import { VERSION } from "@/lib/updates";
import { Sandboxes } from "@/sandbox";

import { check, failed, ok, sandboxCheck, warning, type Check } from "./health";
import { getMaintenance, saveMaintenance } from "./state";

type Env = Record<string, string | undefined>;

export type Probes = {
  env: Env;
  sandboxes: Pick<Sandboxes, "checkFirewall">;
  /** Whether Plenum answers at its own public address. */
  reach: (url: URL) => Promise<boolean>;
  /** Whether the preview server answers here. */
  preview: () => Promise<boolean>;
  github: () => Promise<void>;
};

const probes = (): Probes => ({
  env: process.env,
  sandboxes: new Sandboxes(),
  reach: async (url) => (await fetch(url, { signal: AbortSignal.timeout(5_000) })).ok,
  preview: () => new Promise((resolve) => {
    // Any answer will do: without a link from Plenum it refuses.
    const request = get({ host: "127.0.0.1", port: PREVIEW_PORT, timeout: 5_000 }, (response) => {
      response.resume();
      resolve(true);
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
    request.on("close", () => resolve(false));
  }),
  github: checkApp,
});

export function selfChecks(db: Db, { env, sandboxes, reach, preview, github }: Probes = probes()): Promise<Check[]> {
  return Promise.all([
    check(msg("Sign-in"), async () => {
      if (!env.APP_ENCRYPTION_KEY) return failed(msg("APP_ENCRYPTION_KEY is not set."));
      if (!URL.canParse(env.APP_URL ?? "")) return failed(msg("APP_URL is not a full URL."));
      const [owner] = await db.select({ id: users.id }).from(users)
        .where(and(eq(users.role, "owner"), isNotNull(users.passwordHash)));
      const oauth = [["GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET"], ["GITLAB_CLIENT_ID", "GITLAB_CLIENT_SECRET"],
        ["GITEA_CLIENT_ID", "GITEA_CLIENT_SECRET"]].some((names) => names.every((name) => env[name]));
      if (!oauth && !owner) return warning(msg("No sign-in provider is set up, and the owner has no password."));
      const reached = await reach(new URL("/api/health", env.APP_URL)).catch(() => false);
      return reached ? ok(msg("Set up, and Plenum answers at its address."))
        : warning(msg("Set up, but the server could not reach its own APP_URL. Check that you can sign in."));
    }),
    sandboxCheck(sandboxes),
    check(msg("Preview"), async () => {
      if (!env.PREVIEW_URL) return warning(msg("PREVIEW_URL is not set, so previews are off."));
      const config = previewConfig(env);
      if ("problem" in config) return failed(config.problem!);
      return await preview() ? ok(msg("The preview server answers. Its public address is not tried."))
        : failed(msg("The preview server does not answer."));
    }),
    check(msg("GitHub"), async () => {
      if (!env.GITHUB_APP_ID && !env.GITHUB_APP_CLIENT_ID) return warning(msg("GitHub is not set up."));
      await github();
      return ok(msg("GitHub accepts the app's ID and private key."));
    }),
  ]);
}

/** Runs the checks, keeps the result and alerts the owner of failures. */
export async function runSelfCheck(db: Db, build?: string, run = selfChecks, alert = alertOwner) {
  const checks = await run(db);
  await saveMaintenance({ selfCheck: { build: build ?? await currentBuild(), version: VERSION, at: new Date().toISOString(), checks } });
  if (checks.some((c) => c.state === "failed")) {
    const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.role, "owner"));
    if (owner) await alert(db, owner.id, "selfcheck_failed");
  }
}

/** Changes with every build, so also with a redeploy that keeps the version number. */
export async function currentBuild() {
  const id = await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), ".next/BUILD_ID"), "utf8").catch(() => "");
  return `${VERSION} ${id.trim()}`.trim();
}

/** A minute after start, so that the web and preview servers are listening. */
export function startSelfCheck(delayMs = 60_000) {
  if (process.env.NODE_ENV !== "production") return;
  setTimeout(() => {
    void (async () => {
      const build = await currentBuild();
      if ((await getMaintenance()).selfCheck?.build !== build) await runSelfCheck(getDb(), build);
    })().catch((error: Error) => console.error("Self-check failed to run:", error.message));
  }, delayMs).unref();
}
