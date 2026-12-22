/** Removes a project's secret values from text on its way to a model or the chat. */

const encodings = (value: string) => [
  value,
  value.trim(),
  JSON.stringify(value).slice(1, -1),
  encodeURIComponent(value.toWellFormed()),
  Buffer.from(value).toString("base64").replace(/=+$/, ""),
];

export function scrubber(secrets: { name: string; value: string }[]) {
  const marks = new Map<string, string>();
  for (const { name, value } of secrets) {
    // Commands often print one line of a multi-line key.
    const lines = value.includes("\n")
      ? value.split("\n").map((l) => l.trim()).filter((l) => l.length >= 16 && !l.startsWith("-----"))
      : [];
    for (const form of [...encodings(value), ...lines]) {
      if (form.length >= 6) marks.set(form, `[secret ${name}]`);
    }
  }
  // Longest first, so a secret containing another is removed whole.
  const ordered = [...marks].sort(([a], [b]) => b.length - a.length);
  return (text: string) => ordered.reduce((result, [form, mark]) => result.replaceAll(form, () => mark), text);
}

export type Scrub = ReturnType<typeof scrubber>;

/** `scrub` over every string in a JSON-like value. Returns the same object when nothing matched. */
export function scrubDeep<T>(value: T, scrub: Scrub): T {
  if (typeof value === "string") return scrub(value) as T;
  if (value === null || typeof value !== "object") return value;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return value;
  let changed = false;
  const entries = Object.entries(value).map(([k, v]) => {
    const next = scrubDeep(v, scrub);
    changed ||= next !== v;
    return [k, next] as const;
  });
  if (!changed) return value;
  return (Array.isArray(value) ? entries.map(([, v]) => v) : Object.fromEntries(entries)) as T;
}
