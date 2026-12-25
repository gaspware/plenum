/** A project's definition of done. Safe to import in the browser. */
export type DoneRules = {
  /** The test command must pass, with no test deleted or skipped. */
  tests?: boolean;
  /** Paths every change must touch, such as a changelog. */
  files?: string[];
  /** Commands that must exit with 0, such as a linter. */
  commands?: string[];
  /** Before and after pictures of the pages an agent looked at. Not a rule: it never fails a task. */
  compare?: boolean;
};

export const MAX_RULE_LINES = 10;
export const MAX_RULE_LENGTH = 500;
/** How often the agents may try again before the task is marked not done. */
export const RETRIES = 2;

export const anyRule = (rules: DoneRules) => Boolean(rules.tests || rules.files?.length || rules.commands?.length);

export function parseDoneRules(body: unknown): DoneRules {
  const b = (body ?? {}) as Record<string, unknown>;
  const lines = (value: unknown) => (Array.isArray(value) ? value : [])
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().slice(0, MAX_RULE_LENGTH)).filter(Boolean).slice(0, MAX_RULE_LINES);
  const files = lines(b.files).map((f) => f.replace(/^(\.?\/)+/, ""));
  const commands = lines(b.commands);
  return {
    ...(b.tests === true && { tests: true }),
    ...(files.length && { files }),
    ...(commands.length && { commands }),
    ...(b.compare === true && { compare: true }),
  };
}

export function describeRules(rules: DoneRules) {
  return [
    rules.tests && "The test command passes. No test is deleted, skipped or weakened.",
    ...(rules.files ?? []).map((f) => `The change updates ${f}.`),
    ...(rules.commands ?? []).map((c) => `\`${c}\` succeeds.`),
  ].filter(Boolean).map((line) => `- ${line}`).join("\n");
}

export const isTestFile = (path: string) =>
  /(^|\/)(tests?|__tests__|__snapshots__|specs?|e2e|testdata|fixtures)\//i.test(path) ||
  /([._-](test|spec)|[a-z0-9](Test|Tests|Spec))\.[a-z]+$/.test(path) ||
  /(^|\/)(test_[^/]*|conftest)\.py$/.test(path);

const SKIPPED = /\.(skip|only|todo|skipIf|runIf)\b\s*[.(]|\b(xit|xtest|xdescribe|fit|fdescribe)\s*\(|@(pytest\.mark\.(skip|xfail)|unittest\.skip)|\bpytest\.skip\(|\bt\.Skip(Now|f)?\(|markTest(Skipped|Incomplete)|@(Disabled|Ignore)\b|#\[ignore/;

/** `deleted` are the paths git calls deleted; `patch` is a diff with no context lines. */
export function weakenedTests(deleted: string[], patch: string) {
  const found = deleted.filter(isTestFile).map((path) => `The test file ${path} was deleted.`);
  let file = "";
  const skipped = new Set<string>();
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++ ")) file = line.slice(4).replace(/^b\//, "");
    else if (line.startsWith("+") && isTestFile(file) && SKIPPED.test(line)) skipped.add(file);
  }
  return [...found, ...[...skipped].map((path) => `A test in ${path} is now skipped or narrowed to a few.`)];
}
