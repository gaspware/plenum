/** Tools the agents may use. Every one runs in the project's sandbox. */
import { jsonSchema, tool, type ToolSet } from "ai";

import type { Slot } from "@/lib/agents/models";
import { COMMANDS, type CommandSpec, type Mode } from "@/lib/commands";
import { fileWindow, headTail } from "@/lib/agents/truncate";
import { checkHeader, decodeLines, decodeText, encodeText, isFormDataPath, isWorkbookPath, WORKBOOK_NOTICE } from "@/lib/files/vba";
import type { ProjectEnv } from "@/lib/variables";
import { fileVersion, type Sandboxes } from "@/sandbox";
import { withWriteLock } from "@/sandbox/lock";
import { workspacePath } from "@/sandbox/paths";
import { msg } from "@/lib/i18n";

export type Workspace = Pick<Sandboxes, "ensure" | "exec" | "readFile" | "writeFile" | "stop">
  & Partial<Pick<Sandboxes, "upgrade">>;
export type SubagentSlot = Exclude<Slot, "orchestrator">;

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;

function define(description: string, properties: Record<string, object>, required: string[] = []) {
  const schema = { type: "object" as const, properties, required, additionalProperties: false };
  return tool({ description, inputSchema: jsonSchema(schema) });
}

const DEFINITIONS = {
  list: define("List a directory.", { path: string }),
  read: define("Read a numbered window of a file.", { path: string, start: integer, limit: integer }, ["path"]),
  search: define("Search file contents with a regular expression.", { pattern: string, path: string }, ["pattern"]),
  git_status: define("Show the branch and changed files.", {}),
  git_diff: define("Show uncommitted changes to tracked files.", {}),
  edit: define(
    "Replace one exact, unique piece of text in a file.",
    { path: string, old: string, new: string },
    ["path", "old", "new"],
  ),
  write: define("Create or overwrite a file.", { path: string, content: string }, ["path", "content"]),
  shell: define("Run a shell command in the repository.", { command: string }, ["command"]),
  show: define(
    "Show the user a file in the chat: a chart or picture (.png, .jpg, .svg), a table (.csv, .tsv), a Jupyter " +
      "notebook with its outputs (.ipynb), or .html, .md or text. Run a notebook first so that it has outputs.",
    { path: string },
    ["path"],
  ),
  browser: define(
    "Use the app in a real browser. \"open\" goes to a path, starting the app first if needed (\"command\" restarts it). " +
      "Every action returns the page as text with numbered elements; click and type take such a number as ref. " +
      "\"screenshot\" shows the page to the user, and to you if you can see images.",
    {
      action: { type: "string", enum: ["open", "click", "type", "press", "scroll", "read", "screenshot"] },
      url: string, command: string, port: integer, ref: integer, text: string,
      key: { type: "string", description: "Enter, Escape, Tab, Backspace or an arrow key." },
      direction: { type: "string", enum: ["down", "up"] },
      screen: { type: "string", enum: ["desktop", "phone"] },
    },
    ["action"],
  ),
  game: define(
    "Play a game. \"start\" launches it: target \"web\" opens a page (url, command, port as for browser), target " +
      "\"window\" runs a desktop program on a virtual screen (command). \"keys\" holds keys together for ms, " +
      "\"click\" clicks at x,y on the 1024x640 screen, \"look\" waits for ms. Every action returns a screenshot " +
      "and the program's errors. Give the same target every time.",
    {
      action: { type: "string", enum: ["start", "look", "click", "keys"] },
      target: { type: "string", enum: ["web", "window"] },
      command: string, url: string, port: integer, x: integer, y: integer, ms: integer,
      keys: { type: "array", items: string, description: "Up, Down, Left, Right, Space, Enter, Escape, Tab, Shift, Control, a to z, 0 to 9." },
    },
    ["action", "target"],
  ),
  generate_image: define(
    "Make a picture with an image model and save it in the repository, as .png, .jpg or .webp. Each one costs money.",
    {
      path: string, prompt: string,
      transparent: { type: "boolean", description: "A see-through background, for sprites and icons." },
    },
    ["path", "prompt"],
  ),
  generate_sound: define(
    "Make a sound effect and save it in the repository, as .mp3. Each one costs money.",
    {
      path: string, prompt: string, loop: { type: "boolean" },
      seconds: { type: "number", description: "Length, 0.5 to 30. 2 if left out." },
    },
    ["path", "prompt"],
  ),
  web_search: define("Search the web. Returns titles, addresses and short extracts.", { query: string }, ["query"]),
  web_fetch: define(
    "Read a public web page or documentation as text. A long page is read on with \"start\".",
    { url: string, start: integer },
    ["url"],
  ),
};

type ToolName = keyof typeof DEFINITIONS;

const WEB: ToolName[] = ["web_search", "web_fetch"];

export const TOOLS: Record<Slot, ToolName[]> = {
  orchestrator: [],
  scout: ["list", "read", "search", "git_status", "show", ...WEB],
  builder: ["list", "read", "search", "git_status", "edit", "write", "shell", "show", "browser", ...WEB],
  reviewer: ["read", "search", "shell", "git_diff", "show", "browser", ...WEB],
};

export type { Mode };

export const pickTools = (names: readonly string[]): ToolSet =>
  Object.fromEntries(Object.entries(DEFINITIONS).filter(([name]) => names.includes(name)));

/** All a sub-agent gets under a command. Builder is not available at all. */
const READ_TOOLS: ToolName[] = ["list", "read", "search", "git_status", "show", ...WEB];
export const subagents = (mode: Mode): SubagentSlot[] =>
  mode === "implement" ? ["scout", "builder", "reviewer"] : COMMANDS[mode].helpers;

function orchestratorTools(mode: Mode, hasImages: boolean, buildingPlan: boolean, custom: string[], auto: boolean): ToolSet {
  const delegate = define(
    "Start a helper on a task in its own thread. It sees only the task, so include all it needs. Its report arrives " +
      "later as a message.",
    {
      agent: { type: "string", enum: [...subagents(mode), ...(mode === "implement" ? custom : [])] },
      title: { type: "string", description: "A few words naming the piece of work." },
      task: string,
      thread: { type: "string", description: "An earlier thread's id, to follow up with the same helper." },
      ...(auto && { difficulty: {
        type: "string", enum: ["simple", "hard"],
        description: "simple: a small, clear task a cheaper model can do. hard: everything else.",
      } }),
      ...(hasImages && { images: { type: "boolean", description: "Also show the helper the user's attached images." } }),
      ...(buildingPlan && {
        steps: { type: "array", items: integer, description: "The plan's step numbers this finishes." },
      }),
    },
    ["agent", "task"],
  );
  if (mode === "implement" || !COMMANDS[mode].savesPlan) return { delegate };
  const save = define("Save the plan for the user to review.", { title: string, content: string }, ["title", "content"]);
  return { delegate, save_plan: save };
}

/** The tools an agent is offered, and the only ones the server runs for it. */
export function toolSet(
  slot: Slot, mode: Mode, hasImages = false, buildingPlan = false, custom: string[] = [], auto = false,
): ToolSet {
  if (slot === "orchestrator") return orchestratorTools(mode, hasImages, buildingPlan, custom, auto);
  if (mode === "implement") return Object.fromEntries(TOOLS[slot].map((name) => [name, DEFINITIONS[name]]));
  if (!subagents(mode).includes(slot)) return {};
  const command: CommandSpec = COMMANDS[mode];
  if (slot === "reviewer" && command.runs) {
    const names: ToolName[] = command.plays ? [...TOOLS.reviewer, "game"] : TOOLS.reviewer;
    return Object.fromEntries(names.map((name) => [name, DEFINITIONS[name]]));
  }
  return Object.fromEntries(READ_TOOLS.map((name) => [name, DEFINITIONS[name]]));
}

export function text(input: unknown, key: string, fallback?: string): string {
  const value = (input as Record<string, unknown> | null)?.[key];
  if (typeof value === "string") return value;
  if (value === undefined && fallback !== undefined) return fallback;
  throw new Error(`"${key}" must be a string`);
}

const number = (input: unknown, key: string) => Number((input as Record<string, unknown>)?.[key]) || undefined;

/** Runs one workspace tool. Failures are thrown, for the model to read. */
export async function runTool(
  sandbox: Workspace,
  projectId: string,
  name: string,
  input: unknown,
  signal: AbortSignal,
  secrets?: Pick<ProjectEnv, "env" | "scrub">,
  /** Folders of the task's further repositories. */
  repositories: string[] = [],
): Promise<string> {
  // Before any truncation, which could otherwise cut a secret in half and let part of it through.
  const scrub = secrets?.scrub ?? ((value: string) => value);
  signal.throwIfAborted();
  const exec = async (command: string[], okCodes = [0], env?: string[]) => {
    const result = await withWriteLock(projectId, () => sandbox.exec(projectId, command, { signal, env }));
    const output = scrub(`${decodeLines(result.stdout)}${result.stderr}`);
    if (result.timedOut) throw new Error(headTail(`The command timed out.\n${output}`));
    if (!okCodes.includes(result.exitCode)) throw new Error(headTail(`Exit code ${result.exitCode}\n${output}`));
    return headTail(output);
  };
  const read = async (path: string) => {
    if (isWorkbookPath(path)) throw new Error(WORKBOOK_NOTICE);
    const data = await sandbox.readFile(projectId, path);
    return { data, content: decodeText(path, data) ?? data.toString() };
  };
  // VBA modules go back in the encoding and line endings Excel imports.
  const encode = (path: string, content: string, previous: Buffer | null) => {
    if (isFormDataPath(path)) throw new Error(msg("A .frx file is binary and belongs to Excel. Leave it as it is."));
    checkHeader(path, content, previous);
    return encodeText(path, content, previous);
  };

  /** A Git command in every repository of the task, each under its folder's name. */
  const everywhere = async (args: string[]) => {
    const main = await exec(["git", ...args]);
    if (!repositories.length) return main;
    const parts = [main && `== main repository\n${main}`];
    for (const dir of repositories) {
      const output = await exec(["git", "-C", dir, ...args]);
      parts.push(output && `== ${dir}/\n${output}`);
    }
    return headTail(parts.filter(Boolean).join("\n"));
  };

  switch (name) {
    case "list":
      return exec(["ls", "-Ap", "--", workspacePath(text(input, "path", "."))]);
    case "read":
      return headTail(
        fileWindow(scrub((await read(text(input, "path"))).content), number(input, "start"), number(input, "limit")),
        20_000,
      );
    case "search": {
      const path = workspacePath(text(input, "path", "."));
      // rg exits 1 when nothing matches.
      const found = await exec(
        ["rg", "-n", "--no-heading", "-C2", "--max-columns=500", "-e", text(input, "pattern"), "--", path],
        [0, 1],
      );
      return found || "No matches.";
    }
    case "git_status":
      return everywhere(["status", "--short", "--branch"]);
    case "git_diff":
      return (await everywhere(["diff", "HEAD"])) || "No changes to tracked files.";
    case "edit": {
      const path = text(input, "path");
      const { data, content: before } = await read(path);
      // Modules end lines with CRLF, which a model rarely writes.
      const crlf = before.includes("\r\n");
      const lines = (value: string) => (crlf ? value.replace(/\r?\n/g, "\r\n") : value);
      const old = lines(text(input, "old"));
      const parts = old ? before.split(old) : [];
      if (parts.length !== 2) throw new Error(`"old" must match exactly once; found ${Math.max(0, parts.length - 1)}`);
      signal.throwIfAborted();
      // The user may save from the editor between the read and this write.
      const after = encode(path, parts.join(lines(text(input, "new"))), data);
      await sandbox.writeFile(projectId, path, after, fileVersion(data));
      return "Edited.";
    }
    case "write": {
      const path = text(input, "path");
      const previous = await sandbox.readFile(projectId, path).catch(() => null);
      await sandbox.writeFile(projectId, path, encode(path, text(input, "content"), previous));
      return "Written.";
    }
    case "shell":
      return (await exec(["sh", "-c", text(input, "command")], [0], secrets?.env)) || "Done, with no output.";
    default:
      throw new Error(msg(`Unknown tool: ${name}`));
  }
}
