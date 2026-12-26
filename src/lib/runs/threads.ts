/** Working threads, and the copy of the checkout a second builder writes in. In memory: one app instance. */
import { ChangesError, run } from "@/lib/changes";
import { withWriteLock } from "@/sandbox/lock";
import { workspacePath } from "@/sandbox/paths";

import type { Workspace } from "./tools";
import { msg } from "@/lib/i18n";

export type LiveThread = { conversationId: string; controller: AbortController; mailbox: string[] };

// On globalThis: route bundles can each load their own copy of this module.
const shared = globalThis as { plenumThreads?: Map<string, LiveThread> };
const live = (shared.plenumThreads ??= new Map());

export function openThread(id: string, conversationId: string) {
  let found = live.get(id);
  if (!found) live.set(id, (found = { conversationId, controller: new AbortController(), mailbox: [] }));
  return found;
}

export const closeThread = (id: string) => void live.delete(id);

const working = (conversationId: string, id: string) => {
  const found = live.get(id);
  return found?.conversationId === conversationId ? found : undefined;
};

/** For the thread's next step. False when it is not working. */
export function tellThread(conversationId: string, id: string, message: string) {
  return Boolean(working(conversationId, id)?.mailbox.push(message));
}

export function stopThread(conversationId: string, id: string) {
  const found = working(conversationId, id);
  found?.controller.abort();
  return Boolean(found);
}

const PREAMBLE = `
set -eu
g() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c commit.gpgsign=false "$@"; }
export GIT_AUTHOR_NAME=Plenum GIT_AUTHOR_EMAIL=plenum@localhost GIT_COMMITTER_NAME=Plenum GIT_COMMITTER_EMAIL=plenum@localhost
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The tree of everything in a checkout, without touching its index.
tree() {
  cp -p "$(g -C "$1" rev-parse --path-format=absolute --git-path index)" "$work/index"
  GIT_INDEX_FILE="$work/index" g -C "$1" add -A
  GIT_INDEX_FILE="$work/index" g -C "$1" write-tree
}
`;

/** `$1` is the copy's folder. Prints the commit the copy starts from. */
const COPY = `${PREAMBLE}
exclude=$(g rev-parse --git-path info/exclude)
mkdir -p "$(dirname "$exclude")"
grep -qxF '/.plenum-threads/' "$exclude" 2>/dev/null || echo '/.plenum-threads/' >> "$exclude"
base=$(g commit-tree "$(tree .)" -p HEAD -m thread)
g worktree add --quiet --detach "$1" "$base" >&2
echo "$base"
`;

/** Applies what changed in the copy `$1` since `$2`. Prints the files left with conflict markers. */
const MERGE = `${PREAMBLE}
g diff --binary --no-ext-diff --no-textconv "$2" "$(tree "$1")" > "$work/patch"
[ -s "$work/patch" ] || exit 0
tree . > /dev/null
export GIT_INDEX_FILE="$work/index"
if ! g apply --3way --whitespace=nowarn "$work/patch" >&2; then
  conflicts=$(g diff --name-only --diff-filter=U)
  [ -n "$conflicts" ] || exit 2
  echo "$conflicts"
fi
`;

/** A git worktree inside the sandbox, holding the checkout as it is now, uncommitted work included. */
export async function copyCheckout(sandbox: Workspace, workspace: string, id: string) {
  const dir = `.plenum-threads/${id}`;
  const shell = async (script: string, ...args: string[]) => {
    const { stdout } = await run(sandbox, workspace, ["sh", "-c", script, "sh", ...args]);
    return stdout.toString().trim();
  };
  const base = await withWriteLock(workspace, () => shell(COPY, dir));
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new ChangesError(msg("Could not copy the workspace."));
  const inside = (file: string) => `${dir}/${workspacePath(file)}`;
  const scoped: Workspace = {
    ensure: (checkout) => sandbox.ensure(checkout),
    stop: (checkout) => sandbox.stop(checkout),
    exec: (checkout, command, options) =>
      sandbox.exec(checkout, ["sh", "-c", 'cd -- "$0" && exec "$@"', dir, ...command], options),
    readFile: (checkout, file) => sandbox.readFile(checkout, inside(file)),
    writeFile: (checkout, file, content, expected) => sandbox.writeFile(checkout, inside(file), content, expected),
  };
  return {
    sandbox: scoped,
    /** A note for the thread's report, empty when everything applied. */
    async merge() {
      const conflicts = await withWriteLock(workspace, () => shell(MERGE, dir, base));
      return conflicts ? `\nBringing its changes back left conflict markers in:\n${conflicts}` : "";
    },
    async remove() {
      await withWriteLock(workspace, () =>
        shell('git worktree remove --force "$1" && rmdir .plenum-threads 2>/dev/null || true', dir),
      ).catch((error: Error) => console.error("Could not remove a thread's copy:", error.message));
    },
  };
}
