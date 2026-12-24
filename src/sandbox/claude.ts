/**
 * Claude Code runs in a container of its own beside a checkout's sandbox: the same image and files,
 * plus the user's saved login, which Plenum's agents never get near. Ids here are `claude:<checkout>`,
 * so idle stopping and terminals keep them apart from the sandboxes.
 */
import { claudeConfig, sandboxConfig, type ClaudeConfig, type SandboxConfig } from "./config";
import { Docker } from "./docker";
import { claudeNames, hostConfig, KILL_MARKED, KILL_TERMINALS, lifecycle, removed, TERMINAL, volumeMount } from "./index";
import * as sandboxUse from "./limit";
import { withWriteLock } from "./lock";
import { WORKSPACE } from "./paths";

const PREFIX = "claude:";
const CHAT_SCRIPT = "/usr/local/lib/plenum/claude-chat.mjs";
export const CONFIG_DIR = "/home/node/.claude";
const ENV = [`CLAUDE_CONFIG_DIR=${CONFIG_DIR}`, "DISABLE_AUTOUPDATER=1"];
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
/** Claude Code first, then an ordinary shell. */
const CLAUDE_TERMINAL = SHARED_WRAPPER + TERMINAL.replace("bash -i\n", "claude\nbash -i\n");

export const claudeKey = (checkout: string) => `${PREFIX}${checkout}`;
const checkoutId = (key: string) => key.slice(PREFIX.length);

export function loginVolume(userId: string) {
  if (!/^[0-9a-z-]+$/i.test(userId)) throw new Error("Invalid user id");
  return `plenum-claude-login-${userId.toLowerCase()}`;
}

export class ClaudeSandboxes {
  private docker: Docker;

  /** `userId` is whose login a new container gets; only `ensure` needs it. */
  constructor(
    private userId = "",
    private sandbox: SandboxConfig = sandboxConfig(),
    private claude: ClaudeConfig = claudeConfig(),
  ) {
    this.docker = new Docker(sandbox.dockerHost);
  }

  /** Starts the container. A stopped one is made afresh, so it runs the current image. */
  ensure(key: string): Promise<void> {
    const checkout = checkoutId(key);
    return lifecycle(checkout, () => {
      if (!this.claude.enabled) throw new Error("Claude Code is not turned on.");
      if (removed.has(checkout)) throw new Error("The project was deleted.");
      sandboxUse.touch(key);
      return withWriteLock("claude-admission", async () => {
        const running = await this.running();
        if (running.includes(key.toLowerCase())) return;
        for (const other of sandboxUse.toStop(running, this.claude.maxRunning)) await this.stop(other);
        await this.create(checkout);
      });
    });
  }

  private async create(checkout: string) {
    const names = claudeNames(checkout);
    const login = loginVolume(this.userId);
    const Labels = { "plenum.claude": checkout, "plenum.user": this.userId };
    await this.docker.call("POST", "/volumes/create", { Name: names.workspaceVolume, Labels: { "plenum.project": checkout } });
    await this.docker.call("POST", "/volumes/create", { Name: login, Labels: { "plenum.claude-login": this.userId } });
    await this.docker.call(
      "POST",
      "/networks/create",
      { Name: names.network, Driver: "bridge", Options: { "com.docker.network.bridge.name": names.bridge }, Labels },
      [409],
    );
    await this.docker.call("DELETE", `/containers/${names.container}?force=true`, undefined, [404]);
    await this.docker.call("POST", `/containers/create?name=${names.container}`, {
      Image: this.sandbox.image,
      Cmd: ["sleep", "infinity"],
      User: "node",
      WorkingDir: WORKSPACE,
      Labels,
      HostConfig: hostConfig(
        names.network,
        [volumeMount(names.workspaceVolume, WORKSPACE), volumeMount(login, CONFIG_DIR)],
        this.claude.memoryBytes,
        this.sandbox.nanoCpus,
      ),
    });
    await this.docker.call("POST", `/containers/${names.container}/start`);
  }

  private async list(label: string, all = false) {
    const filters = encodeURIComponent(JSON.stringify({ label: [label], ...(all ? {} : { status: ["running"] }) }));
    const found = await this.docker.call<{ Names: string[] }[]>("GET", `/containers/json?all=${all}&filters=${filters}`);
    return (found ?? []).flatMap(({ Names }) => Names.flatMap((n) => n.match(/^\/plenum-claude-(.+)$/)?.[1] ?? []));
  }

  async running(): Promise<string[]> {
    return (await this.list("plenum.claude")).map(claudeKey);
  }

  async stopIdle(): Promise<void> {
    if (!this.claude.enabled) return;
    await withWriteLock("claude-admission", async () => {
      for (const key of sandboxUse.idle(await this.running(), this.sandbox.idleMs)) await this.stop(key);
    });
  }

  async stop(key: string): Promise<void> {
    const { container } = claudeNames(checkoutId(key));
    await this.docker.call("POST", `/containers/${container}/stop?t=5`, undefined, [404]);
  }

  /** Removes the user's containers, then the saved login. */
  async signOut(userId: string): Promise<void> {
    await withWriteLock("claude-admission", async () => {
      for (const checkout of await this.list(`plenum.user=${userId}`, true)) {
        await this.docker.call("DELETE", `/containers/${claudeNames(checkout).container}?force=true`, undefined, [404]);
      }
      await this.docker.call("DELETE", `/volumes/${loginVolume(userId)}`, undefined, [404]);
    });
  }

  async terminal(key: string, id: string, size: { cols: number; rows: number }, env: string[] = []) {
    sandboxUse.touch(key);
    const terminal = await this.docker.tty(claudeNames(checkoutId(key)).container, ["sh", "-c", CLAUDE_TERMINAL], [
      ...env,
      "TERM=xterm-256color",
      `PLENUM_TERMINAL=${id}`,
      ...ENV,
    ]);
    await terminal.resize(size.cols, size.rows).catch(() => {});
    return terminal;
  }

  /** Sends one chat message. The stream carries stream-json lines; see sandbox/claude-chat.mjs. */
  chat(key: string, session: string, message: string, env: string[] = []) {
    return this.docker.stream(
      claudeNames(checkoutId(key)).container,
      ["node", CHAT_SCRIPT, session, message],
      [...env, ...ENV, "PLENUM_CHAT=1"],
    );
  }

  /** Allows or denies what a chat message asked for. `question` is the id from the stream. */
  async answer(key: string, question: string, allow: boolean) {
    await this.docker.exec(
      claudeNames(checkoutId(key)).container,
      { Cmd: ["sh", "-c", 'printf %s "$1" > "$0.answer"', question, allow ? "allow" : "deny"] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }

  /** Ends the chat message being worked on. Closing its stream would not. */
  async stopChat(key: string) {
    await this.docker.exec(
      claudeNames(checkoutId(key)).container,
      { Cmd: ["sh", "-c", KILL_MARKED("PLENUM_CHAT"), "sh", "", ""] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }

  async killTerminals(key: string, { only = "", keep = [] }: { only?: string; keep?: string[] }) {
    await this.docker.exec(
      claudeNames(checkoutId(key)).container,
      { Cmd: ["sh", "-c", KILL_TERMINALS, "sh", keep.join(" "), only] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }
}
