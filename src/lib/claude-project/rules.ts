/** Limits and texts for importing a Claude project, shared with the browser. */
export const MAX_UPLOAD = 7 * 1024 * 1024;

/** For the user to paste into their Claude project, which has no export button for all of it. */
export const EXPORT_PROMPT = `I am moving this project to another tool. Make one ZIP file named claude-project.zip and give it to me to download. Put in it:
- instructions.md: this project's custom instructions, word for word.
- memory/: every project memory file, unchanged, under its own name.
- files/: every file in the project's shared files or knowledge, unchanged, keeping folders.
- memory/handover.md: what you know about the project that is in none of the above, such as open work and decisions.
Leave out passwords, keys, tokens and other secrets. List anything you could not include.`;
