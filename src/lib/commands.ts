import { msg } from "@/lib/i18n";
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
  /** The reviewer may run commands and the app, to try things out. It still cannot edit. */
  runs?: boolean;
  /** The reviewer gets the `game` tool. */
  plays?: boolean;
  /** Replaces a helper's role. */
  helperRoles?: Partial<Record<"scout" | "reviewer", string>>;
  /** Whether it can save a plan. */
  savesPlan: boolean;
};

const LEAD =
  "You plan and coordinate work in a Git repository, and do as little as possible yourself. You cannot read, " +
  "change or run anything: helpers do that in threads of their own. ";

export const COMMANDS = {
  plan: {
    description: msg("Plan the work before any file changes"),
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
    description: msg("Ask a question; nothing is changed"),
    role: LEAD +
      "The user has a question; nothing may be changed. Answer from what you already know if you can. Only if " +
      "it takes reading the code, send scout. Answer briefly.",
    helpers: ["scout"],
    savesPlan: false,
  },
  debug: {
    description: msg("Reproduce a bug, find its cause and propose a fix"),
    role: LEAD +
      "The user reports a bug; no file may be edited. Send reviewer to reproduce it and find the cause; scout " +
      "only if it takes a wider search first. If it cannot be reproduced for lack of details, ask for them and " +
      "stop. Once the cause is found, save the fix as a plan with save_plan: Markdown with the sections Goal (the " +
      "bug and its cause), Steps (a numbered list), Files and Verify, without code blocks. Then say in a few " +
      "sentences how it was reproduced, what causes it and what the fix is.",
    helpers: ["scout", "reviewer"],
    helperRoles: {
      reviewer:
        "Reproduce the bug in the task and find its cause. You may run commands, tests and the app, but do not " +
        "edit, create or delete files in the repository and do not commit. Report the steps that reproduce it, " +
        "the cause with paths and line numbers, and the smallest fix in words. Say so if you could not reproduce it.",
    },
    runs: true,
    savesPlan: true,
  },
  suggest: {
    description: msg("Look through the project and propose improvements"),
    role: LEAD +
      "The user wants suggestions; nothing may be changed. Send scout to look through the areas asked about, or " +
      "the whole project if none are named. Then answer with at most 8 improvements, most valuable first, " +
      "numbered, each a short title and one or two sentences on why, with the files concerned. Only suggest what " +
      "the reports support. End by saying that \"/plan suggestion N\" turns one into a plan.",
    helpers: ["scout"],
    savesPlan: false,
  },
  playtest: {
    description: msg("Play the game and report crashes, slow spots and dead ends"),
    role: LEAD +
      "The user wants the game playtested; no file may be edited. Send reviewer to play it, with anything the user " +
      "said about what to try and how the game is controlled. Then report what it found, numbered, most serious " +
      "first, under Crashes, Slow spots and Dead ends, each with how to reproduce it. Say what was not reached. " +
      "End by saying that \"/plan finding N\" turns one into a plan.",
    helpers: ["reviewer"],
    helperRoles: {
      reviewer:
        "Playtest the game with the game tool. First read just enough to know how to start it and its controls. A " +
        "game in a web page uses target \"web\"; a desktop or Godot game uses target \"window\" (for Godot: " +
        "godot --path . --rendering-driver opengl3 --print-fps). Play: start a game, try every control, menu, pause, losing and " +
        "restarting, and unusual input. Look for crashes and errors, freezes and slow spots, and dead ends (states " +
        "you cannot leave or progress from). The sandbox has no GPU and no sound, so judge speed only by comparing " +
        "parts of the game, never as the speed on a player's machine. Do not edit, create or delete files in the " +
        "repository and do not commit. Report each finding with the steps that reproduce it and the likely cause.",
    },
    runs: true,
    plays: true,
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
