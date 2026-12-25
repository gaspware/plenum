/** Starts each terminal agent in a throwaway container without a network. */
import { randomUUID } from "node:crypto";

import { AGENTS, type AgentId } from "@/lib/terminal/agents";

import { loginVolume } from "./claude";
import { enabledAgents, sandboxConfig, type SandboxConfig } from "./config";
import { Docker } from "./docker";
import { hostConfig, volumeMount } from "./index";

/** `signedIn` is absent for agents that cannot be asked without reading their login. */
export type AgentCheck = { agent: AgentId; works: boolean; version?: string; signedIn?: boolean };

/** The agent's own command that exits 0 when someone is signed in. */
const STATUS: Partial<Record<AgentId, string[]>> = { claude: ["auth", "status"], codex: ["login", "status"] };

async function checkAgent(docker: Docker, config: SandboxConfig, userId: string, agent: AgentId): Promise<AgentCheck> {
  const { command, dir, env } = AGENTS[agent];
  const name = `plenum-check-${randomUUID()}`;
  const login = loginVolume(userId, agent);
  try {
    await docker.call("POST", "/volumes/create", { Name: login, Labels: { "plenum.claude-login": userId } });
    await docker.call("POST", `/containers/create?name=${name}`, {
      Image: config.image,
      Cmd: ["sleep", "120"],
      User: "node",
      Env: [...env],
      HostConfig: hostConfig("none", [volumeMount(login, dir)], config.memoryBytes, config.nanoCpus),
    });
    await docker.call("POST", `/containers/${name}/start`);
    const run = (args: string[]) => docker.exec(name, { Cmd: ["timeout", "30", command, ...args], Env: [...env] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(45_000) });
    const version = await run(["--version"]);
    if (version.exitCode !== 0) return { agent, works: false };
    const status = STATUS[agent];
    return {
      agent, works: true,
      version: version.stdout.toString().trim().split("\n")[0].slice(0, 80),
      ...(status && { signedIn: (await run(status)).exitCode === 0 }),
    };
  } catch (error) {
    console.error("Agent check:", error instanceof Error ? error.message : error);
    return { agent, works: false };
  } finally {
    await docker.call("DELETE", `/containers/${name}?force=true`, undefined, [404]).catch(() => {});
  }
}

/** One at a time: each takes a sandbox's worth of memory. Only this server's logins are looked at. */
export async function checkAgents(
  userId: string, config = sandboxConfig(), docker = new Docker(config.dockerHost), agents = enabledAgents(),
) {
  const results: AgentCheck[] = [];
  for (const agent of agents) results.push(await checkAgent(docker, config, userId, agent));
  return results;
}
