/** Limits and choices for project notes, shared with the browser. */
export const KINDS = { command: "Command", decision: "Decision", fact: "Fact" } as const;
export type Kind = keyof typeof KINDS;
export const isKind = (value: unknown): value is Kind => typeof value === "string" && Object.hasOwn(KINDS, value);

export const MAX_NOTE_CHARS = 300;
export const MAX_NOTES = 100;
/** Caps what notes add to every model call, about 500 tokens. */
export const MAX_PROMPT_CHARS = 2_000;
export const MAX_SAVES_PER_RUN = 5;

export type Note = { id: string; kind: Kind; text: string; agent: string | null; updatedAt: string };

/** The notes that fit in the prompt: the user's own first, then the most recently changed. */
export function inPrompt<T extends Pick<Note, "text" | "agent" | "updatedAt">>(notes: T[]) {
  const ranked = [...notes].sort((a, b) => Number(a.agent !== null) - Number(b.agent !== null) || b.updatedAt.localeCompare(a.updatedAt));
  let used = 0;
  const kept = new Set<T>();
  for (const note of ranked) {
    if (used + note.text.length > MAX_PROMPT_CHARS) continue;
    used += note.text.length;
    kept.add(note);
  }
  return { kept, used };
}
