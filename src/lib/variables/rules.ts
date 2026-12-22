/** Rules for project variables that the browser and the server share. */

export const MAX_VARIABLES = 100;
export const MAX_VALUE = 32_000;
/** Shorter values cannot be removed from text without mangling it. */
export const MIN_SECRET = 6;

export type Entry = { name: string; value: string; secret: boolean };

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** The sandbox needs these as they are, or commands stop working. */
const RESERVED = ["PATH", "HOME", "USER", "HOSTNAME"];

/** Why this entry cannot be saved, or null. */
export function entryError({ name, value, secret }: Entry) {
  if (!NAME.test(name)) return `"${name}" is not a valid name. Use letters, digits and _, not starting with a digit.`;
  if (RESERVED.includes(name)) return `${name} is used by the sandbox and cannot be changed.`;
  if (value.length > MAX_VALUE) return `${name} is longer than ${MAX_VALUE.toLocaleString("en-US")} characters.`;
  if (value.includes("\0")) return `${name} contains a null character.`;
  if (secret && value.trim().length < MIN_SECRET) {
    return `${name}: a secret needs at least ${MIN_SECRET} characters. Turn Secret off for shorter values.`;
  }
  return null;
}

const SECRET_NAME = /SECRET|TOKEN|KEY|PASS|PWD|CREDENTIAL|AUTH|PRIVATE|DSN/i;

/**
 * A first guess for imported lines; the user can change it. By a telling name, a password in a URL, or a
 * long mixed value. Guessing secret for a word such as `development` would blank it out of all output.
 */
export const looksSecret = ({ name, value }: { name: string; value: string }) =>
  value.length >= MIN_SECRET &&
  (SECRET_NAME.test(name) || /:\/\/[^/\s]*:[^/\s]*@/.test(value) || /^(?=.*\d)(?=.*[a-z])[\w+/=.-]{20,}$/i.test(value));

/** Reads `.env` text: comments, `export`, and quoted values that may span lines. */
export function parseEnv(text: string) {
  const found = new Map<string, string>();
  const line = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(?:"((?:\\[\s\S]|[^"\\])*)"|'([^']*)'|([^\n]*))/gm;
  for (const [, name, double, single, bare] of text.replace(/\r\n?/g, "\n").matchAll(line)) {
    const value = double !== undefined
      ? double.replace(/\\([nrt"\\])/g, (_, c: string) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c)
      : single ?? bare.replace(/(^|\s)#.*$/, "").trim();
    found.set(name, value);
  }
  return [...found].map(([name, value]) => ({ name, value }));
}
