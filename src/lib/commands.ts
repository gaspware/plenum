/**
 * Commands that change how the orchestrator works, typed as `/name` in the chat. A new one is one entry
 * here; without a command the orchestrator implements. Safe to import in the browser.
 */
export type CommandSpec = {
  description: string;
  /** Replaces the orchestrator's role. */
  role: string;
  /** The sub-agents it may delegate to. They can only read. */
  helpers: ("scout" | "reviewer")[];
  /** Whether it can save a plan. */
  savesPlan: boolean;
};

const LEAD =
  "You plan and coordinate work in a Git repository, and do as little as possible yourself. You cannot read, " +
  "change or run anything: helpers do that in threads of their own. ";

export const COMMANDS = {
  plan: {
    description: "Plan the work before any file changes",
    role: LEAD +
      "You are planning; nothing may be changed. Send scout to read what you need to know. If an answer from the " +
      "user would change the plan, ask it and stop. A request to make or change something is a request to plan " +
      "it: never write the file or its code, in the plan or in your answer. Otherwise save the plan with save_plan: Markdown with the " +
      "sections Goal, Steps (a numbered list), Files and Verify. Describe what to do, never how in code: no code " +
      "blocks or snippets, the builder decides the code. Then answer in a sentence or two.",
    helpers: ["scout"],
    savesPlan: true,
  },
  ask: {
    description: "Ask a question; nothing is changed",
    role: LEAD +
      "The user has a question; nothing may be changed. Answer from what you already know if you can. Only if " +
      "it takes reading the code, send scout. Answer briefly.",
    helpers: ["scout"],
    savesPlan: false,
  },
} satisfies Record<string, CommandSpec>;

export type Command = keyof typeof COMMANDS;
export type Mode = Command | "implement";

export const isCommand = (value: string): value is Command => Object.hasOwn(COMMANDS, value);
export const isMode = (value: unknown): value is Mode =>
  value === "implement" || (typeof value === "string" && isCommand(value));

/** Splits a leading `/command` off a chat message. */
export function parseCommand(draft: string): { mode: Mode; text: string } {
  const found = /^\/([a-z]+)(?:\s+|$)/i.exec(draft);
  const name = found?.[1].toLowerCase();
  return name && isCommand(name) ? { mode: name, text: draft.slice(found![0].length) } : { mode: "implement", text: draft };
}

/** The message as it was typed. */
export const withCommand = (mode: Mode, text: string) => (mode === "implement" ? text : `/${mode} ${text}`);
