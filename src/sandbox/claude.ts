/**
 * A terminal agent (Claude Code, Codex, ...) runs in a container of its own beside a checkout's
 * sandbox: the same image and files, plus the user's saved login for that agent only, which Plenum's
 * agents never get near. Ids here are `<agent>:<checkout>`, so idle stopping and terminals keep them
 * apart from the sandboxes.
 */
import { AGENT_IDS, AGENTS, isAgentId, type AgentId } from "@/lib/terminal/agents";

import { claudeConfig, enabledAgents, sandboxConfig, type ClaudeConfig, type SandboxConfig } from "./config";
import { Docker } from "./docker";
import { serviceEnv } from "@/lib/environment/catalog";
import { connectServices, environmentOf, startServices } from "./environment";
import { dockerFor, machines } from "./placement";
import { createNetwork } from "./egress";
import { agentNames, hostConfig, KILL_MARKED, KILL_TERMINALS, lifecycle, removed, sandboxNames, TERMINAL, volumeMount } from "./index";
import * as sandboxUse from "./limit";
import { withWriteLock } from "./lock";
import { WORKSPACE } from "./paths";
import { msg } from "@/lib/i18n";

const CHAT_SCRIPT = "/usr/local/lib/plenum/claude-chat.mjs";
export const CONFIG_DIR = AGENTS.claude.dir;
const ENV = AGENTS.claude.env;
/**
 * In a project other people can edit, the files are theirs too: the repository's Claude settings, hooks
 * and MCP servers, and git's hooks and file monitor, would run with the owner's login.
 */
const SHARED_GIT = [
  "GIT_CONFIG_COUNT=2", "GIT_CONFIG_KEY_0=core.hooksPath", "GIT_CONFIG_VALUE_0=/dev/null",
  "GIT_CONFIG_KEY_1=core.fsmonitor", "GIT_CONFIG_VALUE_1=false",
];
export const sharedEnv = (shared: boolean) => [`PLENUM_SHARED=${shared ? 1 : 0}`, ...(shared ? SHARED_GIT : [])];
/** A `claude` that leaves the repository's settings out, also when typed again in the shell. */
export const SHARED_WRAPPER = `if [ "$PLENUM_SHARED" = 1 ]; then
  bin=$(mktemp -d)
  printf '#!/bin/sh\\nexec "%s" --setting-sources user --strict-mcp-config "$@"\\n' "$(command -v claude)" > "$bin/claude"
  chmod +x "$bin/claude"
  PATH="$bin:$PATH"
fi
`;
/** The agent first, then an ordinary shell. */
const agentTerminal = (agent: AgentId) =>
  (agent === "claude" ? SHARED_WRAPPER : "") + TERMINAL.replace("bash -i\n", `${AGENTS[agent].command}\nbash -i\n`);

export const agentKey = (checkout: string, agent: AgentId) => `${agent}:${checkout}`;
export const claudeKey = (checkout: string) => agentKey(checkout, "claude");
export function parseKey(key: string): { agent: AgentId; checkout: string } {
  const [agent, checkout] = key.split(":");
  if (!isAgentId(agent) || !checkout) throw new Error(msg("Invalid agent container key"));
  return { agent, checkout };
}
const container = (key: string) => agentNames(parseKey(key).checkout, parseKey(key).agent).container;

export function loginVolume(userId: string, agent: AgentId = "claude") {
  if (!/^[0-9a-z-]+$/i.test(userId)) throw new Error(msg("Invalid user id"));
  return `plenum-${agent}-login-${userId.toLowerCase()}`;
}

export class ClaudeSandboxes {
  /** `userId` is whose login a new container gets; only `ensure` needs it. */
  constructor(
    private userId = "",
    private sandbox: SandboxConfig = sandboxConfig(),
    private claude: ClaudeConfig = claudeConfig(),
  ) {}

  private on(key: string) {
    return dockerFor(parseKey(key).checkout, this.sandbox);
  }

  /** Starts the container. A stopped one is made afresh, so it runs the current image. */
  ensure(key: string): Promise<void> {
    const { agent, checkout } = parseKey(key);
    return lifecycle(checkout, () => {
      if (!enabledAgents().includes(agent) && !(agent === "claude" && this.claude.enabled)) {
        throw new Error(`${AGENTS[agent].name} is not turned on.`);
      }
      if (removed.has(checkout)) throw new Error(msg("The project was deleted."));
      sandboxUse.touch(key);
      return (async () => {
        const docker = await dockerFor(checkout, this.sandbox);
        await withWriteLock("claude-admission", async () => {
        const running = await this.list(docker, "plenum.claude");
        if (running.includes(key.toLowerCase())) {
          // A redeploy made a new egress service, which has to be attached again.
          const names = agentNames(checkout, agent);
          await createNetwork(docker, names, checkout, { "plenum.claude": checkout, "plenum.user": this.userId }, agent);
          await this.services(docker, checkout, names.network);
          return;
        }
        for (const other of sandboxUse.toStop(running, this.claude.maxRunning)) await this.stopOn(docker, other);
        await this.create(docker, checkout, agent);
        });
      })();
    });
  }

  private async create(docker: Docker, checkout: string, agent: AgentId) {
    const names = agentNames(checkout, agent);
    const login = loginVolume(this.userId, agent);
    const Labels = { "plenum.claude": checkout, "plenum.user": this.userId };
    await docker.call("POST", "/volumes/create", { Name: names.workspaceVolume, Labels: { "plenum.project": checkout } });
    await docker.call("POST", "/volumes/create", { Name: login, Labels: { "plenum.claude-login": this.userId } });
    const Env = await createNetwork(docker, names, checkout, Labels, agent);
    const services = await this.services(docker, checkout, names.network);
    await docker.call("DELETE", `/containers/${names.container}?force=true`, undefined, [404]);
    await docker.call("POST", `/containers/create?name=${names.container}`, {
      Image: this.sandbox.image,
      Cmd: ["sleep", "infinity"],
      User: "node",
      WorkingDir: WORKSPACE,
      Labels,
      Env: services.length ? [...(Env ?? []), ...serviceEnv(services)] : Env,
      HostConfig: hostConfig(
        names.network,
        [volumeMount(names.workspaceVolume, WORKSPACE), volumeMount(login, AGENTS[agent].dir)],
        this.claude.memoryBytes,
        this.sandbox.nanoCpus,
      ),
    });
    await docker.call("POST", `/containers/${names.container}/start`);
  }

  /** The project's services, shared with its sandbox and reachable from the agent's own network. */
  private async services(docker: Docker, checkout: string, network: string) {
    const { services } = await environmentOf(checkout);
    // They start on the sandbox's network, which has to exist.
    const home = sandboxNames(checkout);
    if (services.length) {
      await createNetwork(docker, home, checkout, { "plenum.project": checkout });
      await startServices(docker, checkout, home.network, services, (net, mounts, memory) =>
        hostConfig(net, mounts, memory, this.sandbox.nanoCpus));
      await connectServices(docker, checkout, network, services);
    }
    return services;
  }

  private async list(docker: Docker, label: string, all = false) {
    const filters = encodeURIComponent(JSON.stringify({ label: [label], ...(all ? {} : { status: ["running"] }) }));
    const found = await docker.call<{ Names: string[] }[]>("GET", `/containers/json?all=${all}&filters=${filters}`);
    const name = new RegExp(`^/plenum-(${AGENT_IDS.join("|")})-(.+)$`);
    return (found ?? []).flatMap(({ Names }) =>
      Names.flatMap((n) => {
        const match = n.match(name);
        return match ? [agentKey(match[2], match[1] as AgentId)] : [];
      }));
  }

  async running(): Promise<string[]> {
    const all = await machines(this.sandbox);
    return (await Promise.all(all.map((docker) => this.list(docker, "plenum.claude")))).flat();
  }

  async stopIdle(): Promise<void> {
    if (!this.claude.enabled && !enabledAgents().length) return;
    await withWriteLock("claude-admission", async () => {
      for (const docker of await machines(this.sandbox)) {
        for (const key of sandboxUse.idle(await this.list(docker, "plenum.claude"), this.sandbox.idleMs)) await this.stopOn(docker, key);
      }
    });
  }

  async stop(key: string): Promise<void> {
    await this.stopOn(await this.on(key), key);
  }

  private async stopOn(docker: Docker, key: string): Promise<void> {
    await docker.call("POST", `/containers/${container(key)}/stop?t=5`, undefined, [404]);
  }

  /** Removes the user's containers of one agent, then its saved login. */
  async signOut(userId: string, agent: AgentId = "claude"): Promise<void> {
    await withWriteLock("claude-admission", async () => {
      // A computer that is away keeps its login until it is signed out again.
      for (const docker of await machines(this.sandbox)) {
        for (const key of await this.list(docker, `plenum.user=${userId}`, true)) {
          if (parseKey(key).agent !== agent) continue;
          await docker.call("DELETE", `/containers/${container(key)}?force=true`, undefined, [404]);
        }
        await docker.call("DELETE", `/volumes/${loginVolume(userId, agent)}`, undefined, [404]);
      }
    });
  }

  async terminal(key: string, id: string, size: { cols: number; rows: number }, env: string[] = []) {
    sandboxUse.touch(key);
    const { agent } = parseKey(key);
    const terminal = await (await this.on(key)).tty(container(key), ["sh", "-c", agentTerminal(agent)], [
      ...env,
      "TERM=xterm-256color",
      `PLENUM_TERMINAL=${id}`,
      ...AGENTS[agent].env,
    ]);
    await terminal.resize(size.cols, size.rows).catch(() => {});
    return terminal;
  }

  /** Sends one chat message. The stream carries stream-json lines; see sandbox/claude-chat.mjs. */
  async chat(key: string, session: string, message: string, env: string[] = []) {
    return (await this.on(key)).stream(
      container(key),
      ["node", CHAT_SCRIPT, session, message],
      [...env, ...ENV, "PLENUM_CHAT=1"],
    );
  }

  /** Allows or denies what a chat message asked for. `question` is the id from the stream. */
  async answer(key: string, question: string, allow: boolean) {
    await (await this.on(key)).exec(
      container(key),
      { Cmd: ["sh", "-c", 'printf %s "$1" > "$0.answer"', question, allow ? "allow" : "deny"] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }

  /** Ends the chat message being worked on. Closing its stream would not. */
  async stopChat(key: string) {
    await (await this.on(key)).exec(
      container(key),
      { Cmd: ["sh", "-c", KILL_MARKED("PLENUM_CHAT"), "sh", "", ""] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }

  async killTerminals(key: string, { only = "", keep = [] }: { only?: string; keep?: string[] }) {
    await (await this.on(key)).exec(
      container(key),
      { Cmd: ["sh", "-c", KILL_TERMINALS, "sh", keep.join(" "), only] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }
}
