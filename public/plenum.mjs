#!/usr/bin/env node
// Plenum from your terminal. One file, no dependencies, Node 22 or newer.
import { chmod, lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HELP = `Usage: node plenum.mjs <command>
  login <server-url>                 save the server and an API token
  projects                           list your projects
  tasks <project>                    list a project's tasks
  start <project> <message>          start a task and follow it
      --task ID                      send to an existing task
      --plan | --ask                 plan or answer without changing code
      --no-follow                    do not wait
  follow <project> <task>            follow a task
  stop <project> <task>              stop its run
  import <folder> <project>          copy a folder into the project (nothing is committed)
      --task ID                      into that task's checkout
      --include-secrets              also copy likely secrets, hidden from git
      --dry-run                      only list what would happen

<project> is an id, "owner/name" or "name". PLENUM_URL and PLENUM_TOKEN override the saved login.`;

// The same rules as the server's src/lib/import/rules.ts.
const MAX_FILE = 2 * 1024 * 1024;
const MAX_FILES = 2000;
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_BATCH_FILES = 100;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const SKIPPED = new Set([".git", "node_modules", ".next", ".venv", "venv", "__pycache__", ".gradle", "Pods", ".DS_Store"]);
const SECRET_NAME = new RegExp(
  "^(\\.env(\\..*)?|.*\\.env|.*\\.(pem|key|p12|pfx|jks|keystore|ppk)|id_(rsa|dsa|ecdsa|ed25519)|" +
    "\\.(npmrc|pypirc|netrc|htpasswd|git-credentials)|auth\\.json|wp-config\\.php|credentials(\\.json)?|" +
    "service[-_]?account.*\\.json|secrets?\\.(json|ya?ml|toml|php|env))$",
);
const EXAMPLE = /\.(example|sample|template|dist)$/;

export function isSecret(file, content = "") {
  const parts = file.toLowerCase().split("/");
  const name = parts.at(-1);
  if (EXAMPLE.test(name)) return false;
  return SECRET_NAME.test(name) || parts.includes(".ssh") || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(content);
}

/** Server text must not be able to drive the terminal. */
export const clean = (text) => String(text ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const line = (text) => clean(text).replace(/\s+/g, " ").slice(0, 200);

const configFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "plenum", "config.json");

async function config() {
  const saved = JSON.parse(await readFile(configFile(), "utf8").catch(() => "{}"));
  const url = process.env.PLENUM_URL || saved.url;
  // A saved token is only for the server it was saved with.
  const token = process.env.PLENUM_TOKEN || (url === saved.url ? saved.token : undefined);
  if (!url || !token) throw new Error("Not signed in. Run: node plenum.mjs login <server-url>");
  return { url, token };
}

async function call({ url, token }, route, { method = "GET", body } = {}) {
  const response = await fetch(`${url.replace(/\/+$/, "")}/api/v1${route}`, {
    method,
    // The token goes to this server only.
    redirect: "error",
    headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(clean(await response.text()).slice(0, 500) || `HTTP ${response.status}`);
  return response.json();
}

async function login(url) {
  if (!url || !/^https?:\/\//.test(url)) throw new Error("Give the server's address, starting with https://");
  const { protocol, hostname } = new URL(url);
  if (protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    console.error("Warning: over http the token can be read on the network.");
  }
  let token = process.env.PLENUM_TOKEN;
  if (!token) {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    token = (await prompt.question("API token (Settings > API tokens): ")).trim();
    prompt.close();
  }
  await call({ url, token }, "/projects");
  const file = configFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ url, token }), { mode: 0o600 });
  await chmod(file, 0o600);
  console.log("Signed in.");
}

async function project(server, name) {
  if (!name) throw new Error("Which project?");
  const all = await call(server, "/projects");
  const found = all.filter((p) => p.id === name || p.repository === name || p.repository.split("/").at(-1) === name);
  const exact = found.find((p) => p.id === name);
  if (exact) return exact.id;
  if (found.length === 1) return found[0].id;
  if (!found.length) throw new Error(`No project called ${name}. See: node plenum.mjs projects`);
  throw new Error(`Several projects match ${name}; use the id:\n${found.map((p) => `${p.id}  ${p.repository}`).join("\n")}`);
}

function show(event) {
  switch (event.type) {
    case "user": return `\n> ${clean(event.text)}`;
    case "text": return `\n${clean(event.text)}`;
    case "tool": return `  · ${line(event.tool)} ${line(event.input)}`;
    case "notice": return `  ! ${clean(event.text)}`;
    case "thread": return `  [${line(event.title)}: ${line(event.status)}]`;
    case "plan": return `\nPlan: ${line(event.title)}\n${clean(event.content)}`;
    case "changes": return `\n${event.total} files changed\n${event.files.map((f) => `  ${line(f.status)} ${line(f.path)}`).join("\n")}`;
    case "status": return event.status === "running" ? "" : `\nRun ${line(event.status)}.`;
    default: return "";
  }
}

/** Prints events after `after` until a run that has reported since then ends. */
async function follow(server, projectId, task, after = 0) {
  let ended = null;
  for (;;) {
    const { events, status } = await call(server, `/projects/${projectId}/tasks/${encodeURIComponent(task)}?after=${after}`);
    for (const event of events) {
      after = event.id;
      if (event.type === "status") ended = event.status === "running" ? null : event.status;
      const text = show(event);
      if (text) console.log(text);
    }
    // Following a task that already ended: nothing more will come.
    if (ended || (!after && status && status !== "running")) return ended === "failed" ? 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

/** The folder's files. Links are not followed, so nothing outside the folder is read. */
export async function collect(root, includeSecrets) {
  const out = { files: [], secrets: [], large: [], links: [] };
  let bytes = 0;
  async function walk(relative) {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      // Workbooks can hold sensitive data, so they are never uploaded.
      if (SKIPPED.has(entry.name) || /\.(xlsx|xlsm|xlsb|xls|xltx|xltm|xlam|xla)$/i.test(entry.name)) continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) out.links.push(name);
      else if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) {
        const full = path.join(root, name);
        const { size } = await lstat(full);
        if (size > MAX_FILE) { out.large.push(name); continue; }
        const content = await readFile(full);
        const secret = isSecret(name, content.toString("latin1"));
        if (secret) out.secrets.push(name);
        if (secret && !includeSecrets) continue;
        bytes += size;
        out.files.push({ path: name, size, content });
        if (out.files.length > MAX_FILES || bytes > MAX_BYTES) {
          throw new Error(`Too much to import: at most ${MAX_FILES} files and ${MAX_BYTES / 1024 / 1024} MB.`);
        }
      }
    }
  }
  await walk("");
  return out;
}

async function importFolder(folder, projectName, options) {
  if (!folder) throw new Error("Which folder?");
  const found = await collect(path.resolve(folder), options["include-secrets"]);
  const list = (title, names) => names.length && console.log(`${title}:\n${names.map((n) => `  ${clean(n)}`).join("\n")}`);
  list("Over 2 MB, left out", found.large);
  list("Links, left out", found.links);
  if (!options["include-secrets"]) list("Likely secrets, left out (--include-secrets copies them, hidden from git)", found.secrets);
  if (options["dry-run"]) return void list("Would import", found.files.map((f) => f.path));
  if (!found.files.length) throw new Error("No files to import.");

  const server = await config();
  const id = await project(server, projectName);
  const query = options.task ? `?conversation=${encodeURIComponent(options.task)}` : "";
  const total = { written: [], hidden: [], secrets: [], failed: [] };
  for (let start = 0; start < found.files.length; ) {
    let end = start;
    let bytes = 0;
    while (end < found.files.length && end - start < MAX_BATCH_FILES && bytes + found.files[end].size <= MAX_BATCH_BYTES) {
      bytes += found.files[end++].size;
    }
    const files = found.files.slice(start, end).map((f) => ({ path: f.path, content: f.content.toString("base64") }));
    const result = await call(server, `/projects/${id}/files${query}`, {
      method: "POST", body: { files, includeSecrets: options["include-secrets"] === true },
    });
    for (const key of Object.keys(total)) total[key].push(...result[key]);
    start = end;
  }
  list("Copied and hidden from git", total.hidden);
  list("Not copied: git already tracks them", total.secrets);
  list("Failed", total.failed.map((f) => `${f.path}: ${f.error}`));
  console.log(`Imported ${total.written.length + total.hidden.length} files. Review and commit them in Plenum; new tasks see them once pushed.`);
  return total.failed.length ? 1 : 0;
}

export async function main(argv) {
  const { values: options, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      task: { type: "string" }, plan: { type: "boolean" }, ask: { type: "boolean" }, "no-follow": { type: "boolean" },
      "include-secrets": { type: "boolean" }, "dry-run": { type: "boolean" }, help: { type: "boolean" },
    },
  });
  const [command, first, ...rest] = positionals;
  if (!command || command === "help" || options.help) return void console.log(HELP);
  if (command === "login") return login(first);
  if (command === "import") return importFolder(first, rest[0], options);

  const server = await config();
  if (command === "projects") {
    for (const p of await call(server, "/projects")) console.log(`${p.id}  ${line(p.repository)}  ${line(p.role)}`);
    return;
  }
  if (!["tasks", "start", "follow", "stop"].includes(command)) throw new Error(HELP);
  const id = await project(server, first);
  if (command === "tasks") {
    for (const t of await call(server, `/projects/${id}/tasks`)) console.log(`${t.id}  ${line(t.title)}`);
    return;
  }
  if (command === "start") {
    const message = rest.join(" ");
    if (!message) throw new Error("What should it do?");
    let after = 0;
    if (options.task) {
      // What the task did before is not printed again.
      const { events } = await call(server, `/projects/${id}/tasks/${encodeURIComponent(options.task)}`);
      after = events.at(-1)?.id ?? 0;
    }
    const { conversationId } = await call(server, `/projects/${id}/tasks`, {
      method: "POST",
      body: { message, conversationId: options.task, mode: options.plan ? "plan" : options.ask ? "ask" : "implement" },
    });
    console.log(`Task ${clean(conversationId)}`);
    if (options["no-follow"]) return;
    return follow(server, id, conversationId, after);
  }
  if (!rest[0]) throw new Error("Which task?");
  if (command === "follow") return follow(server, id, rest[0]);
  const { stopped } = await call(server, `/projects/${id}/tasks/${encodeURIComponent(rest[0])}`, { method: "DELETE" });
  console.log(stopped ? "Stopped." : "Nothing was running.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code ?? 0; },
    (error) => { console.error(error.cause ? `${error.message}: ${error.cause.message}` : error.message); process.exitCode = 1; },
  );
}
