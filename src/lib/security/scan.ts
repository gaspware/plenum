/** Looks for leaked keys, weak code and risky packages in the lines a change adds. Pure. */
import { isTestFile } from "@/lib/done/rules";
import { findSecrets } from "@/lib/quality/report";

type Rule = [string, RegExp];

const JS: Rule[] = [
  ["eval of code", /(?<![.\w])eval\s*\(|\bnew Function\s*\(/],
  ["certificate check turned off", /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/],
  ["unescaped HTML", /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*\+?=(?!\s*(""|''|``))/],
  ["shell command built from text", /\bexec(Sync)?\s*\(\s*(`[^`]*\$\{|["'][^"']*["']\s*\+)/],
  ["database query built from text", /\.(query|execute)\s*\(\s*(`[^`]*\$\{|["'][^"']*["']\s*\+)/],
  ["MD5 hash", /createHash\s*\(\s*["'`]md5/i],
];
const PYTHON: Rule[] = [
  ["eval of code", /(?<![.\w])(eval|exec)\s*\(/],
  ["certificate check turned off", /\bverify\s*=\s*False\b/],
  ["shell command built from text", /\bshell\s*=\s*True\b/],
  ["unsafe loading of data", /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?!.*Safe)/],
  ["database query built from text", /\.execute\s*\(\s*(f["']|["'][^"']*["']\s*[%+])/],
];
const PHP: Rule[] = [
  ["eval of code", /(?<![>:\w])eval\s*\(/],
  ["certificate check turned off", /CURLOPT_SSL_VERIFY(PEER|HOST)\s*(,|=>)\s*(false|0)\b/i],
  ["request data in a shell command", /(?<![>:\w])(shell_exec|system|exec|passthru|popen)\s*\(.*\$_(GET|POST|REQUEST|COOKIE)/],
  ["request data printed unescaped", /(\becho\b|<\?=)\s*\$_(GET|POST|REQUEST|COOKIE)/],
  ["request data in a database query", /\b(SELECT|INSERT|UPDATE|DELETE)\b.*\$_(GET|POST|REQUEST|COOKIE)/i],
  ["unsafe loading of data", /\bunserialize\s*\(\s*\$_/],
];
const CODE: [RegExp, Rule[]][] = [
  [/\.([cm]?[jt]sx?|vue|svelte)$/, JS],
  [/\.py$/, PYTHON],
  [/\.php$/, PHP],
];

const OUTSIDE = "package from outside the registry";
const PACKAGES: [RegExp, Rule[]][] = [
  [/(^|\/)package\.json$/, [
    ["install script", /"(pre|post)?install"\s*:/],
    [OUTSIDE, /:\s*"(git\+|git:|git@|github:|https?:\/\/[^"]*\.(tgz|tar\.gz))/],
  ]],
  [/(^|\/)package-lock\.json$/, [
    ["package that runs an install script", /"hasInstallScript"\s*:\s*true/],
    [OUTSIDE, /"resolved"\s*:\s*"(git|http:)/],
  ]],
  [/(^|\/)requirements[^/]*\.txt$/, [[OUTSIDE, /^\s*(git\+|https?:\/\/|--(extra-)?index-url)|@\s*(git\+|https?:)/]]],
  [/(^|\/)composer\.json$/, [[OUTSIDE, /"type"\s*:\s*"(vcs|git|package)"/]]],
];

/** Where the added lines of a `git diff -U0`, or of patches with a `+++` line each, match. */
function match(diff: string, table: [RegExp, Rule[]][], skip: (file: string) => boolean) {
  const found: string[] = [];
  let file = "";
  let rules: Rule[] = [];
  let line = 0;
  for (const text of diff.split("\n")) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(text);
    if (text.startsWith("+++ ")) {
      file = text.slice(4).replace(/^b\//, "");
      rules = skip(file) ? [] : table.find(([name]) => name.test(file))?.[1] ?? [];
    } else if (hunk) line = Number(hunk[1]);
    else if (text.startsWith("+")) {
      for (const [kind, pattern] of rules) if (pattern.test(text.slice(1))) found.push(`${kind} in ${file}:${line}`);
      line++;
    } else if (text.startsWith(" ")) line++;
  }
  return found;
}

export const findWeakCode = (diff: string) => match(diff, CODE, isTestFile);
export const findRiskyPackages = (diff: string) => match(diff, PACKAGES, () => false);

/** The forges give one page of a pull request's files. */
const MAX_FILES = 100;

/** A pull request's files as the forge gives them. `unscanned` are those too large to come with their lines. */
export function scanFiles(files: { path: string; patch: string; additions: number }[]) {
  const diff = files.map((f) => `+++ b/${f.path}\n${f.patch}`).join("\n");
  return {
    findings: [...findSecrets(diff), ...findWeakCode(diff), ...findRiskyPackages(diff),
      ...(files.length >= MAX_FILES ? [`only the first ${MAX_FILES} files were scanned`] : [])],
    unscanned: files.filter((f) => !f.patch && f.additions > 0).map((f) => f.path),
  };
}
