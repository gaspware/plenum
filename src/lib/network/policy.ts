/** Which websites a project's containers may reach, where the project asks before new ones. */
import { createHmac, timingSafeEqual } from "node:crypto";

import { and, asc, eq, or, sql } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { networkHosts, projects, workspaces } from "@/db/schema";
import { AGENTS, isAgentId, type AgentId } from "@/lib/terminal/agents";

/** Allowed without asking, beside the project's own forge: where packages come from. */
export const ALWAYS_ALLOWED = [
  "registry.npmjs.org", "registry.yarnpkg.com", "pypi.org", "files.pythonhosted.org", "crates.io",
  "static.crates.io", "index.crates.io", "proxy.golang.org", "sum.golang.org", "rubygems.org",
  "repo1.maven.org", "deb.debian.org",
];
const FORGE_HOSTS: Record<string, string[]> = {
  github: ["github.com", "api.github.com", "codeload.github.com", "objects.githubusercontent.com", "raw.githubusercontent.com"],
};

const forgeHosts = (forge: string) => {
  const url = URL.parse(process.env[`${forge.toUpperCase()}_URL`] || (forge === "gitlab" ? "https://gitlab.com" : ""));
  return FORGE_HOSTS[forge] ?? (url ? [url.hostname] : []);
};

const password = (user: string) =>
  createHmac("sha256", process.env.APP_ENCRYPTION_KEY ?? "").update(`plenum:egress:${user}`).digest("hex");

const userName = (checkout: string, agent?: AgentId) => (agent ? `${checkout}.${agent}` : checkout);

/** The proxy address a container uses. The credentials name the checkout, so the proxy need know nothing. */
export function proxyUrl(checkout: string, agent?: AgentId) {
  const user = userName(checkout, agent);
  return `http://${user}:${password(user)}@egress:3128`;
}

/** The checkout and agent the proxy's credentials stand for, or null when they are not ours. */
export function readCredentials(user: string, given: string) {
  const expected = Buffer.from(password(user));
  const actual = Buffer.from(given);
  if (!process.env.APP_ENCRYPTION_KEY || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const [checkout, agent] = user.split(".");
  return { checkout, agent: isAgentId(agent) ? agent : undefined };
}

/** The project a checkout belongs to: its first checkout has the project's own id. */
async function projectOf(db: Db, checkout: string) {
  const [project] = await db.select({ id: projects.id, ask: projects.networkAsk, forge: projects.forge }).from(projects)
    .where(or(eq(projects.id, checkout), sql`${projects.id} in (select ${workspaces.projectId} from ${workspaces} where ${workspaces.id} = ${checkout})`))
    .limit(1);
  return project;
}

export async function asksFirst(checkout: string) {
  // Sandbox tests run without a database.
  if (!process.env.DATABASE_URL) return false;
  return (await projectOf(getDb(), checkout))?.ask ?? false;
}

export const listHosts = (db: Db, projectId: string) =>
  db.select({ host: networkHosts.host, status: networkHosts.status }).from(networkHosts)
    .where(eq(networkHosts.projectId, projectId)).orderBy(asc(networkHosts.createdAt));

export async function decideHost(db: Db, projectId: string, host: string, allowed: boolean) {
  await db.update(networkHosts).set({ status: allowed ? "allowed" : "denied" })
    .where(and(eq(networkHosts.projectId, projectId), eq(networkHosts.host, host)));
}

export const forgetHost = (db: Db, projectId: string, host: string) =>
  db.delete(networkHosts).where(and(eq(networkHosts.projectId, projectId), eq(networkHosts.host, host)));

const MAX_HOSTS = 200;

/** Answers the proxy. A new host is recorded as pending, and the answer waits for the user's. */
export async function mayReach(
  db: Db,
  { checkout, agent }: { checkout: string; agent?: AgentId },
  host: string,
  { waitMs = 90_000, pollMs = 1500 } = {},
) {
  const project = await projectOf(db, checkout);
  if (!project) return false;
  if (!project.ask) return true;
  const builtIn = [...ALWAYS_ALLOWED, ...forgeHosts(project.forge), ...(agent ? AGENTS[agent].hosts : [])];
  if (builtIn.includes(host)) return true;
  const find = async () => (await db.select({ status: networkHosts.status }).from(networkHosts)
    .where(and(eq(networkHosts.projectId, project.id), eq(networkHosts.host, host))))[0]?.status;
  let status = await find();
  if (!status) {
    // A program trying name after name must not fill the table.
    if (await db.$count(networkHosts, eq(networkHosts.projectId, project.id)) >= MAX_HOSTS) return false;
    await db.insert(networkHosts).values({ projectId: project.id, host }).onConflictDoNothing();
    status = "pending";
  }
  for (const end = Date.now() + waitMs; status === "pending" && Date.now() < end; status = await find()) {
    await new Promise((done) => setTimeout(done, pollMs));
  }
  return status === "allowed";
}
