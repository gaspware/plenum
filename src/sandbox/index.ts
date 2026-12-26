/**
 * One container per checkout, on its own network, with the repository on a volume. The ids here are
 * checkout ids: a project's first checkout has the project's id. See lib/workspaces.
 */
import { createHash, randomUUID } from "node:crypto";

import { AGENT_IDS, type AgentId } from "@/lib/terminal/agents";

import { forgetCloned } from "./cloned";
import { androidConfig, sandboxConfig, type SandboxConfig } from "./config";
import { Docker, type ExecResult } from "./docker";
import {
  environmentOf, ownImage, removeServiceData, removeServices, startServices, stopUnusedServices,
} from "./environment";
import * as sandboxUse from "./limit";
import { createNetwork, removeNetwork } from "./egress";
import { dockerFor, machines, RunnerError } from "./placement";
import { withWriteLock } from "./lock";
import { ANDROID_IMAGE, DOCKER_ENV, serviceEnv } from "@/lib/environment/catalog";
import { allowsDocker } from "@/lib/runners/hub";
import { PathError, WORKSPACE, workspacePath } from "./paths";
import { TREE_OPS } from "./tree-ops";
import { msg } from "@/lib/i18n";

const FSOP = "/usr/local/lib/plenum/fsop.mjs";
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 1024 * 1024;
/** `timeout` leads the command's process group, so its pid ($PPID here) is what Stop kills. */
/**
 * An exec's stdin is never closed, so a command reading to the end would wait for ever. `$0` is the
 * number of bytes sent, and the command after it gets exactly those.
 */
export const FEED = 'head -c "$0" | "$@"';
export const RECORD_GROUP = 'echo "$PPID" > "$0"; exec "$@"';
export const KILL_GROUP = 'for i in 1 2 3 4 5 6 7 8 9 10; do [ -s "$0" ] && break; sleep 0.2; done; kill -s KILL -- "-$(cat "$0")"';
/** Pipes stdin and stdout to a local port. Sent inline, so older sandbox images have it too. */
export const TUNNEL = `const s=require("net").connect(+process.argv[1],"127.0.0.1");
s.on("error",()=>process.exit(1));s.on("close",()=>process.exit(0));
process.stdin.pipe(s);s.pipe(process.stdout);`;
/** A dropped packet times out; a connection or a refusal means the host was reached. */
export const PROBE = `const line=require("fs").readFileSync("/proc/net/route","utf8").split("\\n").map(l=>l.split("\\t")).find(f=>f[1]==="00000000");
const host=line[2].match(/../g).reverse().map(h=>parseInt(h,16)).join(".");
const s=require("net").connect(1,host);const done=a=>{console.log(a);process.exit(0)};
s.on("connect",()=>done("open"));s.on("error",e=>done(e.code==="ECONNREFUSED"?"open":"blocked"));setTimeout(()=>done("blocked"),4000);`;
/**
 * An interactive shell. The proxy in front of Docker drops a stream that stays silent for 10
 * minutes, so a NUL byte, which terminals ignore, is printed well within that.
 */
export const TERMINAL = `(while sleep 240 </dev/null >/dev/null 2>&1; do printf '\\0'; done) &
beat=$!
bash -i
status=$?
kill "$beat" 2>/dev/null
exit "$status"`;
/**
 * Closing a terminal's stream stops nothing by itself. Every process a terminal started carries its
 * id in the environment: this kills those of \$2 (all terminals when empty) except the ids in \$1.
 */
export const KILL_MARKED = (marker: string) => `for dir in /proc/[0-9]*; do
  id=$( { tr '\\0' '\\n' <"$dir/environ"; } 2>/dev/null | sed -n 's/^${marker}=//p')
  [ -n "$id" ] || continue
  [ -z "$2" ] || [ "$id" = "$2" ] || continue
  case " $1 " in *" $id "*) ;; *) kill -s KILL "\${dir#/proc/}" 2>/dev/null ;; esac
done
exit 0`;
export const KILL_TERMINALS = KILL_MARKED("PLENUM_TERMINAL");
/** Where the sandbox image keeps its language servers, apart from any project's own packages. */
const SERVERS = "/usr/local/lib/plenum/ts/node_modules/.bin";
export const LANGUAGE_SERVERS = {
  typescript: [`${SERVERS}/tsc`, "--lsp", "--stdio"],
  python: [`${SERVERS}/pyright-langserver`, "--stdio"],
};
export type LanguageServer = keyof typeof LANGUAGE_SERVERS;
/** Each server's processes carry their own mark, so one can be stopped without the other. */
const marker = (server: LanguageServer) => `PLENUM_LSP_${server.toUpperCase()}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identifies a file's content, so a save can tell whether it changed since it was read. */
export const fileVersion = (content: Buffer) => createHash("sha256").update(content).digest("hex");

export class ConflictError extends Error {
  constructor(message = "The file changed since it was read. Read it again.") {
    super(message);
    this.name = "ConflictError";
  }
}

export type TreeOp =
  | { op: "create" | "mkdir" | "delete"; path: string }
  | { op: "rename"; path: string; to: string };

export function sandboxNames(projectId: string) {
  if (!UUID.test(projectId)) throw new Error(msg("Invalid project id"));
  const id = projectId.toLowerCase();
  return {
    container: `plenum-sandbox-${id}`,
    network: `plenum-net-${id}`,
    volume: `plenum-workspace-${id}`,
    // Interface names allow 15 characters. sandbox/firewall.sh matches the prefix.
    bridge: `plnm${id.replaceAll("-", "").slice(0, 10)}`,
  };
}

/** On a sandbox's container: the id of the default image its tools came from. */
const IMAGE_LABEL = "plenum.image";

export const volumeMount = (Source: string, Target: string) => ({ Type: "volume", Source, Target });

/** The limits of every container that runs a task's code. No restart policy: after a reboot the firewall must be in place first. */
export const hostConfig = (network: string, Mounts: ReturnType<typeof volumeMount>[], memory: number, nanoCpus: number) => ({
  NetworkMode: network,
  Mounts,
  Init: true,
  Memory: memory,
  MemorySwap: memory,
  NanoCpus: nanoCpus,
  PidsLimit: 512,
  CapDrop: ["ALL"],
  SecurityOpt: ["no-new-privileges"],
  // Public resolvers: the host's resolver is often on a blocked private address.
  Dns: ["1.1.1.1", "8.8.8.8"],
  Sysctls: { "net.ipv6.conf.all.disable_ipv6": "1" },
});

/** Each agent's one-letter mark in its bridge name. sandbox/firewall.sh matches the `plnm` before it. */
const MARKS: Record<AgentId, string> = { claude: "c", codex: "x", vibe: "v", lumo: "l", opencode: "o", copilot: "p" };

/** The terminal agent's container that shares a checkout's files. See ./claude. */
export function agentNames(checkout: string, agent: AgentId) {
  const { volume } = sandboxNames(checkout);
  const id = checkout.toLowerCase();
  return {
    container: `plenum-${agent}-${id}`,
    network: `plenum-${MARKS[agent]}net-${id}`,
    workspaceVolume: volume,
    bridge: `plnm${MARKS[agent]}${id.replaceAll("-", "").slice(0, 10)}`,
  };
}

// Ids are never reused. Stops a late request from bringing a deleted project's sandbox back.
export const removed = new Set<string>();
/** Keeps `ensure` and `remove` apart without waiting for commands that hold the write lock. */
export const lifecycle = <T>(projectId: string, task: () => Promise<T>) => withWriteLock(`lifecycle:${projectId}`, task);

export class Sandboxes {
  /** `server` keeps to the server's own Docker, for what is about this machine, as its disk is. */
  constructor(private config: SandboxConfig = sandboxConfig(), private server = false) {}

  private on(projectId: string) {
    return this.server ? Promise.resolve(new Docker(this.config.dockerHost)) : dockerFor(projectId, this.config);
  }

  /** Creates whatever is missing and starts the container. */
  ensure(projectId: string): Promise<void> {
    return lifecycle(projectId, () => {
      if (removed.has(projectId)) throw new Error(msg("The project was deleted."));
      return this.admit(projectId);
    });
  }

  /** Recreates the container from the current image. The workspace volume stays; other files do not. */
  upgrade(projectId: string): Promise<void> {
    return lifecycle(projectId, async () => {
      if (removed.has(projectId)) throw new Error(msg("The project was deleted."));
      const { container } = sandboxNames(projectId);
      await (await this.on(projectId)).call("DELETE", `/containers/${container}?force=true`, undefined, [404]);
      await this.admit(projectId);
    });
  }

  /** Makes room under the limit, then starts the sandbox. One at a time, so two cannot take the last place. */
  private admit(projectId: string): Promise<void> {
    sandboxNames(projectId); // Throws on a bad id before anything is asked of Docker.
    sandboxUse.touch(projectId);
    return (async () => {
      // Found before the lock: a computer that is away must not hold up the others.
      const docker = await this.on(projectId);
      // A build takes most of a small server's memory, so idle sandboxes make way for it.
      const max = (await environmentOf(projectId)).image === ANDROID_IMAGE ? 1 : this.config.maxRunning;
      await withWriteLock("admission", async () => {
        // The limit is each computer's own.
        const running = await this.runningOn(docker);
        if (!running.includes(projectId.toLowerCase())) {
          for (const id of sandboxUse.toStop(running, max)) await this.stopOn(docker, id);
        }
        await this.create(docker, projectId);
      });
    })();
  }

  /** Checkout ids of the sandboxes that are running, on every computer. */
  async running(): Promise<string[]> {
    const all = this.server ? [new Docker(this.config.dockerHost)] : await machines(this.config);
    return (await Promise.all(all.map((docker) => this.runningOn(docker)))).flat();
  }

  private async runningOn(docker: Docker): Promise<string[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: ["plenum.project"], status: ["running"] }));
    const list = await docker.call<{ Names: string[] }[]>("GET", `/containers/json?filters=${filters}`);
    return (list ?? []).flatMap(({ Names }) => Names.flatMap((n) => n.match(/^\/plenum-sandbox-(.+)$/)?.[1] ?? []));
  }

  /** Bytes per checkout: its files, and what its container wrote outside them. Null when Docker may not be asked. */
  async diskUsage(): Promise<Map<string, number> | null> {
    type Df = {
      Volumes?: { Labels?: Record<string, string>; Name: string; UsageData?: { Size: number } }[];
      Containers?: { Labels?: Record<string, string>; SizeRw?: number }[];
    };
    const df = await new Docker(this.config.dockerHost).call<Df>("GET", "/system/df").catch((error: Error & { status?: number }) => {
      // A Docker proxy that does not allow it.
      if (error.status === 403) return null;
      throw error;
    });
    if (!df) return null;
    const sizes = new Map<string, number>();
    const add = (id: string | undefined, bytes: number) => id && sizes.set(id, (sizes.get(id) ?? 0) + Math.max(0, bytes));
    for (const volume of df.Volumes ?? []) {
      if (/^plenum-(workspace|data)-/.test(volume.Name)) add(volume.Labels?.["plenum.project"], volume.UsageData?.Size ?? 0);
    }
    for (const container of df.Containers ?? []) add(container.Labels?.["plenum.project"], container.SizeRw ?? 0);
    return sizes;
  }

  /** Removes old builds of Plenum's own images, left untagged by upgrades. Null when Docker may not be asked. */
  async pruneImages(): Promise<number | null> {
    const filters = encodeURIComponent(JSON.stringify({ dangling: ["true"], label: ["plenum.image=1"] }));
    const result = await new Docker(this.config.dockerHost).call<{ SpaceReclaimed?: number }>("POST", `/images/prune?filters=${filters}`)
      .catch((error: Error & { status?: number }) => {
        if (error.status === 403) return null;
        throw error;
      });
    return result ? result.SpaceReclaimed ?? 0 : null;
  }

  /**
   * Starts a throwaway container on a sandbox network and asks it to reach the host, which
   * sandbox/firewall.sh forbids. Also shows that the sandbox image exists.
   */
  async checkFirewall(docker = new Docker(this.config.dockerHost)): Promise<"blocked" | "open"> {
    const id = randomUUID();
    const names = sandboxNames(id);
    try {
      await docker.call("POST", "/networks/create", {
        Name: names.network, Driver: "bridge", Options: { "com.docker.network.bridge.name": names.bridge },
      });
      await docker.call("POST", `/containers/create?name=${names.container}`, {
        Image: this.config.image, Cmd: ["sleep", "60"], User: "node",
        HostConfig: hostConfig(names.network, [], 256 * 1024 * 1024, 1e9),
      });
      await docker.call("POST", `/containers/${names.container}/start`);
      const result = await docker.exec(names.container, { Cmd: ["node", "-e", PROBE] }, {
        maxOutputBytes: 1024, signal: AbortSignal.timeout(20_000),
      });
      const answer = result.stdout.toString().trim();
      if (answer !== "blocked" && answer !== "open") throw new Error(msg("The firewall check gave no answer."));
      return answer;
    } finally {
      await docker.call("DELETE", `/containers/${names.container}?force=true`, undefined, [404]).catch(() => {});
      await docker.call("DELETE", `/networks/${names.network}`, undefined, [404]).catch(() => {});
    }
  }

  /** Stops the sandboxes nothing has used for a while. Their files stay. */
  async stopIdle(): Promise<void> {
    await withWriteLock("admission", async () => {
      for (const docker of await machines(this.config)) {
        await (async () => {
          for (const id of sandboxUse.idle(await this.runningOn(docker), this.config.idleMs)) await this.stopOn(docker, id);
          // Services of a terminal agent that stopped on its own.
          await stopUnusedServices(docker);
        })().catch((error: Error) => console.error("Could not stop idle sandboxes:", error.message));
      }
    });
  }

  private async create(docker: Docker, projectId: string): Promise<void> {
    const names = sandboxNames(projectId);
    const Labels = { "plenum.project": projectId };
    await docker.call("POST", "/volumes/create", { Name: names.volume, Labels });
    const network = await createNetwork(docker, names, projectId, Labels);
    const { image: chosen, services, dockerOn } = await environmentOf(projectId);
    if (dockerOn && !allowsDocker(dockerOn)) {
      throw new RunnerError(msg("This project needs Docker: start the runner on its computer with PLENUM_ALLOW_DOCKER=1."));
    }
    const android = chosen === ANDROID_IMAGE;
    const image = android ? null : chosen;
    await startServices(docker, projectId, names.network, services, (net, mounts, memory) =>
      hostConfig(net, mounts, memory, this.config.nanoCpus));
    // What an upgrade built. A container made from an earlier one is replaced once it has stopped.
    const current = (await docker.call<{ Id?: string }>("GET", `/images/${this.config.image}/json`, undefined, [404]))?.Id;
    type Found = { Id?: string; Image?: string; State?: { Running?: boolean }; Config?: { Labels?: Record<string, string> } };
    let found = await docker.call<Found | undefined>("GET", `/containers/${names.container}/json`, undefined, [404]);
    const made = found?.Config?.Labels?.[IMAGE_LABEL] ?? found?.Image;
    if (found?.Id && current && made && made !== current && !found.State?.Running) {
      await docker.call("DELETE", `/containers/${names.container}?force=true`, undefined, [404]);
      found = undefined;
    }
    if (!found?.Id) {
      const own = image
        ? await ownImage(docker, image, this.config.image,
          { workspace: names.volume, seed: `plenum-seed-${projectId}`, network: names.network },
          (net, mounts, memory) => hostConfig(net, mounts, memory, this.config.nanoCpus))
        : undefined;
      const env = [...(own?.env ?? []), ...(network ?? []), ...serviceEnv(services), ...(dockerOn ? DOCKER_ENV : [])];
      await docker.call(
        "POST",
        `/containers/create?name=${names.container}`,
        {
          Image: this.config.image,
          Cmd: ["sleep", "infinity"],
          User: "node",
          WorkingDir: WORKSPACE,
          // The label asks the runner for the daemon.
          Labels: { ...Labels, ...(current && { [IMAGE_LABEL]: current }), ...(dockerOn && { "plenum.docker": "1" }) },
          Env: env.length ? env : undefined,
          ...own?.config,
          HostConfig: hostConfig(
            names.network, own ? [own.workspace, ...own.tools] : [volumeMount(names.volume, WORKSPACE)],
            android ? androidConfig().memoryBytes : this.config.memoryBytes, this.config.nanoCpus),
        },
        [409],
      );
    }
    // 304: already running.
    await docker.call("POST", `/containers/${names.container}/start`);
  }

  async stop(projectId: string): Promise<void> {
    // A computer that is away stops its sandboxes itself, or has them stopped as idle once it is back.
    const docker = await this.on(projectId).catch((error: Error) => {
      if (error instanceof RunnerError) return null;
      throw error;
    });
    if (docker) await this.stopOn(docker, projectId);
  }

  /** Stops the sandbox and the terminal agents beside it. Files stay. */
  async halt(projectId: string): Promise<void> {
    const docker = await this.on(projectId).catch((error: Error) => {
      if (error instanceof RunnerError) return null;
      throw error;
    });
    if (!docker) return;
    for (const agent of AGENT_IDS) {
      await docker.call("POST", `/containers/${agentNames(projectId, agent).container}/stop?t=5`, undefined, [404]);
    }
    await this.stopOn(docker, projectId);
  }

  private async stopOn(docker: Docker, projectId: string): Promise<void> {
    const { container } = sandboxNames(projectId);
    await docker.call("POST", `/containers/${container}/stop?t=5`, undefined, [404]);
    await stopUnusedServices(docker, projectId);
  }

  /** Deletes the container, network, and workspace volume, on every computer that had one. */
  remove(projectId: string): Promise<void> {
    return lifecycle(projectId, async () => {
      for (const docker of await machines(this.config)) await this.destroy(docker, projectId);
      removed.add(projectId);
    });
  }

  /** Removes the containers and networks of a checkout, keeping its files, so that the next start makes them anew. */
  reset(projectId: string): Promise<void> {
    return lifecycle(projectId, async () => this.removeContainers(await this.on(projectId), projectId));
  }

  /** Deletes a sandbox and its files to free space. A later `ensure` creates an empty one. */
  discard(projectId: string): Promise<void> {
    return lifecycle(projectId, async () => this.destroy(await this.on(projectId), projectId));
  }

  private async removeContainers(docker: Docker, projectId: string): Promise<void> {
    const names = sandboxNames(projectId);
    await removeServices(docker, projectId);
    for (const agent of AGENT_IDS) {
      const beside = agentNames(projectId, agent);
      await docker.call("DELETE", `/containers/${beside.container}?force=true`, undefined, [404]);
      await removeNetwork(docker, beside.network);
    }
    await docker.call("DELETE", `/containers/${names.container}?force=true`, undefined, [404]);
    await removeNetwork(docker, names.network);
  }

  private async destroy(docker: Docker, projectId: string): Promise<void> {
    // The containers mount the workspace volume, so they go first.
    await this.removeContainers(docker, projectId);
    forgetCloned(projectId);
    await docker.call("DELETE", `/volumes/${sandboxNames(projectId).volume}`, undefined, [404]);
    await removeServiceData(docker, projectId);
  }

  /** Runs a command in the workspace. Callers that change files wrap this in `withWriteLock`. */
  async exec(
    projectId: string,
    command: string[],
    options: { timeoutSeconds?: number; maxOutputBytes?: number; stdin?: Buffer; signal?: AbortSignal; env?: string[] } = {},
  ): Promise<ExecResult & { timedOut: boolean }> {
    const limit = this.config.commandTimeoutSeconds;
    const seconds = Math.min(options.timeoutSeconds ?? limit, limit);
    const { signal } = options;
    signal?.throwIfAborted();
    const container = sandboxNames(projectId).container;
    const docker = await this.on(projectId);
    const pidFile = signal && `/tmp/plenum-exec-${randomUUID()}`;
    const fed = options.stdin ? ["sh", "-c", FEED, String(options.stdin.length), ...command] : command;
    const run = pidFile ? ["sh", "-c", RECORD_GROUP, pidFile, ...fed] : fed;
    const kill = () =>
      void docker
        .exec(container, { Cmd: ["sh", "-c", KILL_GROUP, pidFile!] }, { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) })
        .catch((error: Error) => console.error("Could not stop the command:", error.message));
    signal?.addEventListener("abort", kill, { once: true });
    const started = Date.now();
    const done = sandboxUse.markBusy(projectId);
    try {
      const result = await docker.exec(
        container,
        { Cmd: ["timeout", "--signal=KILL", `${seconds}s`, ...run], WorkingDir: WORKSPACE, Env: options.env },
        {
          stdin: options.stdin,
          maxOutputBytes: options.maxOutputBytes ?? MAX_OUTPUT_BYTES,
          // Backstop in case the stream stays open after the command is killed.
          signal: AbortSignal.timeout((seconds + 15) * 1000),
        },
      );
      signal?.throwIfAborted();
      return { ...result, timedOut: result.exitCode === 137 && Date.now() - started >= seconds * 1000 };
    } finally {
      signal?.removeEventListener("abort", kill);
      done();
    }
  }

  /** A stream to a port that something in the sandbox listens on, over `docker exec`: no network route is needed. */
  async tunnel(projectId: string, port: number) {
    sandboxUse.touch(projectId);
    return (await this.on(projectId)).stream(sandboxNames(projectId).container, ["node", "-e", TUNNEL, String(port)]);
  }

  /** What a command in the workspace prints, as it comes: for files too large for `exec` to hold. */
  async stream(projectId: string, command: string[]) {
    sandboxUse.touch(projectId);
    return (await this.on(projectId)).stream(sandboxNames(projectId).container, command);
  }

  /** An interactive shell in the workspace. `id` marks its processes, for `killTerminals`. */
  async terminal(projectId: string, id: string, size: { cols: number; rows: number }, env: string[] = []) {
    sandboxUse.touch(projectId);
    const terminal = await (await this.on(projectId)).tty(sandboxNames(projectId).container, ["sh", "-c", TERMINAL], [
      ...env,
      "TERM=xterm-256color",
      `PLENUM_TERMINAL=${id}`,
    ]);
    // Docker knows the exec is running only once it has started, so a first resize can be early.
    await terminal.resize(size.cols, size.rows).catch(() => {});
    return terminal;
  }

  /** Kills the processes of one terminal, or of every terminal but `keep`. Nothing to do when stopped. */
  async killTerminals(projectId: string, { only = "", keep = [] }: { only?: string; keep?: string[] }) {
    await (await this.on(projectId)).exec(
      sandboxNames(projectId).container,
      { Cmd: ["sh", "-c", KILL_TERMINALS, "sh", keep.join(" "), only] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }

  /** Creates, renames or deletes a file or folder. */
  async changeTree(projectId: string, change: TreeOp): Promise<void> {
    const paths = [change.path, ...(change.op === "rename" ? [change.to] : [])].map(workspacePath);
    if (paths.includes(".")) throw new PathError(msg("The workspace itself cannot be changed"));
    await withWriteLock(projectId, async () => {
      const result = await this.exec(projectId, ["node", "-e", TREE_OPS, change.op, WORKSPACE, ...paths]);
      if (result.exitCode === 3) throw new ConflictError(result.stderr.toString());
      if (result.exitCode !== 0) throw new Error(result.stderr.toString() || msg("Could not change the file"));
    });
  }

  /** Starts a language server on a stream, or returns null when the image lacks it. */
  async languageServer(projectId: string, id: string, server: LanguageServer) {
    const command = LANGUAGE_SERVERS[server];
    const found = await this.exec(projectId, ["test", "-x", command[0]]);
    if (found.exitCode !== 0) return null;
    return (await this.on(projectId)).stream(sandboxNames(projectId).container, [
      "sh", "-c", `id=$1; shift; ${marker(server)}="$id" exec "$@"`, "sh", id, ...command,
    ]);
  }

  /** Closing its stream does not end a language server, so this does. */
  async stopLanguageServers(projectId: string, server: LanguageServer) {
    await (await this.on(projectId)).exec(
      sandboxNames(projectId).container,
      { Cmd: ["sh", "-c", KILL_MARKED(marker(server)), "sh", "", ""] },
      { maxOutputBytes: 1024, signal: AbortSignal.timeout(15_000) },
    );
  }

  async readFile(projectId: string, file: string, maxBytes = MAX_FILE_BYTES): Promise<Buffer> {
    const result = await this.exec(
      projectId,
      ["node", FSOP, "read", WORKSPACE, workspacePath(file), String(maxBytes)],
      { maxOutputBytes: maxBytes },
    );
    if (result.exitCode !== 0) throw new Error(result.stderr.toString() || msg("Could not read the file"));
    return result.stdout;
  }

  /** With `expected`, writes only if the file still has that version. */
  async writeFile(
    projectId: string, file: string, content: string | Buffer, expected?: string, maxBytes = MAX_FILE_BYTES,
  ): Promise<void> {
    const data = Buffer.from(content);
    if (data.length > maxBytes) throw new Error(msg("File is too large"));
    const command = ["node", FSOP, "write", WORKSPACE, workspacePath(file), String(data.length)];
    await withWriteLock(projectId, async () => {
      if (expected !== undefined) {
        const current = await this.readFile(projectId, file).catch(() => null);
        if (!current || fileVersion(current) !== expected) throw new ConflictError();
      }
      const result = await this.exec(projectId, command, { stdin: data });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString() || msg("Could not write the file"));
    });
  }
}
