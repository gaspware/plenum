/** Search and replace across a checkout, with ripgrep in the sandbox. */
import { ConflictError, fileVersion, type Sandboxes } from "@/sandbox";

import { decode1252, decodeText, encodeText, isVbaPath } from "./vba";
import { msg } from "@/lib/i18n";

type Search = Pick<Sandboxes, "exec" | "readFile" | "writeFile">;

export type SearchOptions = {
  query: string;
  regex: boolean;
  matchCase: boolean;
  wholeWord: boolean;
  /** Comma-separated globs. */
  include: string;
  exclude: string;
};

/** `preview` is part of the line; `start` and `end` mark the match in it. `column` is in the whole line. */
export type Match = { line: number; column: number; preview: string; start: number; end: number };
export type FileMatches = { path: string; version: string; matches: Match[] };
export type SearchResult = { files: FileMatches[]; truncated: boolean };

export class SearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchError";
  }
}

export const MAX_MATCHES = 1000;
export const MAX_REPLACE_FILES = 200;
const MAX_QUERY = 1000;
const MAX_PREVIEW = 200;
const CONTEXT = 40;
/** Matches what the editor can open. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT = 4 * 1024 * 1024;
const SKIPPED = [".git", "node_modules", ".venv", "venv", "__pycache__", ".cache", ".next"];

/** Checks an untrusted request body. */
export function searchOptions(body: unknown): SearchOptions | null {
  const { query, regex, matchCase, wholeWord, include = "", exclude = "" } = (body ?? {}) as Record<string, unknown>;
  const text = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_QUERY;
  if (!text(query) || !query || /[\n\0]/.test(query) || !text(include) || !text(exclude)) return null;
  return { query, regex: regex === true, matchCase: matchCase === true, wholeWord: wholeWord === true, include, exclude };
}

/** How ripgrep matches, shared by search and replace so they agree. */
function matching({ query, regex, matchCase, wholeWord }: SearchOptions) {
  return [
    "--no-config", "--encoding=none",
    matchCase ? "--case-sensitive" : "--ignore-case",
    ...(regex ? [] : ["--fixed-strings"]),
    ...(wholeWord ? ["--word-regexp"] : []),
    `--regexp=${query}`,
  ];
}

const globs = (list: string, prefix = "") =>
  list.split(",").map((glob) => glob.trim()).filter(Boolean).map((glob) => `--glob=${prefix}${glob}`);

type RgLine = {
  type: string;
  data: {
    path?: { text?: string };
    lines?: { text?: string; bytes?: string };
    line_number?: number;
    submatches?: { start: number; end: number }[];
  };
};

/** Ripgrep counts bytes; the editor counts UTF-16 units. */
function preview(line: Buffer, from: number, to: number, legacy: boolean) {
  const decode = (bytes: Buffer) => (legacy ? decode1252(bytes) : bytes.toString());
  const column = decode(line.subarray(0, from)).length;
  const length = decode(line.subarray(from, to)).length;
  const text = decode(line).replace(/\r?\n$/, "");
  const cut = column > CONTEXT ? column - CONTEXT : 0;
  const shown = text.slice(cut, cut + MAX_PREVIEW);
  return {
    column,
    preview: (cut ? "…" : "") + shown,
    start: column - cut + (cut ? 1 : 0),
    end: Math.min(column - cut + length, shown.length) + (cut ? 1 : 0),
  };
}

export async function searchFiles(sandbox: Search, projectId: string, options: SearchOptions): Promise<SearchResult> {
  const result = await sandbox.exec(projectId, [
    "rg", "--json", "--hidden", "--sort=path", `--max-filesize=${MAX_FILE_BYTES}`, ...matching(options),
    ...globs(options.include), ...globs(options.exclude, "!"),
    ...SKIPPED.map((name) => `--glob=!${name}`), ".",
  ], { maxOutputBytes: MAX_OUTPUT, timeoutSeconds: 30 });
  // 1: no match. 2 with output: some file could not be read.
  if (result.exitCode > 1 && !result.stdout.length) {
    throw new SearchError(result.stderr.toString().trim() || msg("The search failed"));
  }
  const found = new Map<string, Match[]>();
  let count = 0;
  let truncated = result.truncated || result.timedOut;
  for (const raw of result.stdout.toString().split("\n")) {
    let entry: RgLine;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue; // The end of the output, or the cut in truncated output.
    }
    const { path, lines, line_number: line, submatches } = entry.data ?? {};
    if (entry.type !== "match" || !path?.text || !lines || !line) continue;
    const name = path.text.replace(/^\.\//, "");
    // Lines that are not UTF-8 come as bytes. The editor opens only VBA modules among those.
    const legacy = lines.text === undefined;
    if (legacy && (!isVbaPath(name) || !lines.bytes)) continue;
    const bytes = legacy ? Buffer.from(lines.bytes!, "base64") : Buffer.from(lines.text!);
    for (const { start, end } of submatches ?? []) {
      if (count >= MAX_MATCHES) {
        truncated = true;
        break;
      }
      count++;
      if (!found.has(name)) found.set(name, []);
      // One byte per character in the code page, so byte offsets are already columns.
      found.get(name)!.push({ line, ...preview(bytes, start, end, legacy) });
    }
  }
  const versions = await hash(sandbox, projectId, [...found.keys()]);
  const files = [...found].flatMap(([path, matches]) => {
    const version = versions.get(path);
    return version ? [{ path, version, matches }] : [];
  });
  return { files, truncated };
}

/** The versions a later replace checks against, as `fileVersion` computes them. */
async function hash(sandbox: Search, projectId: string, paths: string[]) {
  const versions = new Map<string, string>();
  if (!paths.length) return versions;
  const { stdout } = await sandbox.exec(projectId, ["sha256sum", "--zero", "--", ...paths], { maxOutputBytes: MAX_OUTPUT });
  for (const entry of stdout.toString().split("\0").filter(Boolean)) {
    versions.set(entry.slice(66), entry.slice(0, 64));
  }
  return versions;
}

export type ReplaceTarget = { path: string; version: string };
export type ReplaceResult = { replaced: string[]; failed: { path: string; reason: string }[] };

/** Takes `head` bytes of stdin, because an exec's stdin never ends. */
const PIPE = 'head -c "$1" | { shift; exec rg "$@"; }';

/** Replaces every match in each file that still has the version it was found in. */
export async function replaceInFiles(
  sandbox: Search, projectId: string, options: SearchOptions, replacement: string, targets: ReplaceTarget[],
): Promise<ReplaceResult> {
  const result: ReplaceResult = { replaced: [], failed: [] };
  // `$` refers to capture groups; without regular expressions it is just a character.
  const value = options.regex ? replacement : replacement.replaceAll("$", "$$$$");
  for (const { path, version } of targets) {
    try {
      const data = await sandbox.readFile(projectId, path);
      if (fileVersion(data) !== version) throw new ConflictError(msg("It changed since the search."));
      // Ripgrep sees a VBA module as UTF-8, so the replacement matches it; it is encoded back below.
      const text = isVbaPath(path) ? decodeText(path, data) : null;
      const input = text === null ? data : Buffer.from(text);
      const output = await sandbox.exec(projectId, [
        "sh", "-c", PIPE, "sh", String(input.length),
        "--passthru", "--no-line-number", "--no-filename", "--color=never", ...matching(options),
        `--replace=${value}`, "-",
      ], { stdin: input, maxOutputBytes: MAX_FILE_BYTES + 1024 });
      if (output.exitCode === 1) continue; // Nothing matches.
      if (output.exitCode !== 0) throw new Error(output.stderr.toString().trim() || msg("The replace failed"));
      if (output.truncated) throw new Error(msg("The result would be too large."));
      // Ripgrep ends every line, also a last one that had no line ending.
      const added = data.at(-1) !== 10 && output.stdout.at(-1) === 10;
      const replaced = added ? output.stdout.subarray(0, -1) : output.stdout;
      await sandbox.writeFile(projectId, path, text === null ? replaced : encodeText(path, replaced.toString(), data), version);
      result.replaced.push(path);
    } catch (error) {
      result.failed.push({ path, reason: error instanceof Error ? error.message : "The replace failed" });
    }
  }
  return result;
}
