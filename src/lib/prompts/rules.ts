/** What a saved prompt may be. Also used in the browser. */
export const MAX_NAME = 40;
export const MAX_TEXT = 8_000;
export const MAX_PROMPTS = 50;

export type Prompt = { id: string; name: string; text: string };

/** One word, so that `/name` can be typed. */
export const promptName = (value: string) =>
  value.trim().toLowerCase().replace(/^\/+/, "").replace(/\s+/g, "-").slice(0, MAX_NAME);

/** What follows a `/` that starts the message, while no space has been typed; else null. */
export const typedPrompt = (draft: string) => /^\/(\S*)$/.exec(draft)?.[1]?.toLowerCase() ?? null;
