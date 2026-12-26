/** Git commands that need a token run here, never in the sandbox. */
import { readFile } from "node:fs/promises";

import { sandboxConfig } from "./config";
import { dockerFor } from "./placement";
import { sandboxNames } from "./index";
import { WORKSPACE } from "./paths";
import { msg } from "@/lib/i18n";

const TIMEOUT_SECONDS = 590;

/**
 * The token arrives on stdin and reaches git only through the environment,
 * so it is in no argument list, container setting, or file.
 */
const AUTH = `
set -eu
IFS= read -r token
IFS= read -r ca || ca=""
export HOME=/tmp GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
# A forge with its own certificate authority: the system's certificates, then that one.
if [ -n "$ca" ]; then
  bundle=$(mktemp)
  cat /etc/ssl/certs/ca-certificates.crt > "$bundle" 2>/dev/null || true
  printf '%s' "$ca" | base64 -d >> "$bundle"
  export GIT_SSL_CAINFO="$bundle"
fi
if [ -n "$token" ]; then
  # The header goes to the server of the URL ($1) and nowhere else.
  server=$(printf '%s' "$1" | sed -E 's#^([a-z]+://[^/]*).*#\\1#')
  case "$server" in https://github.com) user=x-access-token ;; *) user=oauth2 ;; esac
  basic=$(printf '%s:%s' "$user" "$token" | base64 | tr -d '\\n')
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.$server/.extraheader"
  export GIT_CONFIG_VALUE_0="Authorization: Basic $basic"
fi
`;

/** Clones into the current directory and creates the working branch, unless that is the one cloned. */
export const CLONE_SCRIPT = `${AUTH}
# A clone that was cut off leaves files behind.
find . -mindepth 1 -delete
git -c core.hooksPath=/dev/null clone --quiet --branch "$2" -- "$1" .
[ "$2" = "$3" ] || git -c core.hooksPath=/dev/null switch --quiet -c "$3"
`;

/**
 * Clones a further repository into `_repos/$4` of the workspace, unless it is there. The branch `$3`
 * continues the remote one of that name when there is one, else it starts from `$2`. It is cloned
 * aside and moved into place, so a folder that is there is a finished clone.
 */
export const ADD_REPOSITORY_SCRIPT = `${AUTH}
[ ! -L _repos ] && [ ! -L "_repos/$4" ] || { echo "_repos must not be a link." >&2; exit 1; }
g() { git -c core.hooksPath=/dev/null "$@"; }
mkdir -p .git/info _repos
grep -qxF '/_repos/' .git/info/exclude 2>/dev/null || echo '/_repos/' >> .git/info/exclude
[ ! -d "_repos/$4/.git" ] || exit 0
[ ! -e "_repos/$4" ] || { echo "_repos/$4 is in the way of the repository." >&2; exit 1; }
# Cloned where only this container can write: the token is present, and the sandbox must not
# change the clone's config under Git's feet.
tmp=$(mktemp -d)/clone
g clone --quiet --branch "$2" -- "$1" "$tmp"
if g -C "$tmp" rev-parse --quiet --verify "refs/remotes/origin/$3" >/dev/null; then
  [ "$2" = "$3" ] || g -C "$tmp" switch --quiet -c "$3" --track "origin/$3"
else
  g -C "$tmp" switch --quiet -c "$3"
fi
part="_repos/.clone-$4"
rm -rf "$part"
mv "$tmp" "$part"
mv "$part" "_repos/$4"
`;

/** `$1` is the folder of a repository that was taken out of the project. */
export const REMOVE_REPOSITORY_SCRIPT = `
set -eu
[ ! -L _repos ] || exit 1
rm -rf -- "_repos/$1"
`;

/**
 * Fetch and push go through an empty repository that borrows the workspace's objects,
 * so no config or hook an agent wrote applies while the token is present.
 */
const FRESH = `${AUTH}
objects="$PWD/.git/objects"
fresh=$(mktemp -d)
trap 'rm -rf "$fresh"' EXIT
git init --quiet --bare "$fresh"
export GIT_DIR="$fresh" GIT_OBJECT_DIRECTORY="$objects"
`;

/** Arguments: URL, commit, branch. */
export const PUSH_SCRIPT = `${FRESH}
git push --quiet -- "$1" "$2:refs/heads/$3"
`;

/** Arguments: URL, local head (so only new objects download), branch. Prints the fetched commit. */
export const FETCH_SCRIPT = `${FRESH}
git update-ref refs/heads/have "$2"
git fetch --quiet --no-tags -- "$1" "refs/heads/$3"
git rev-parse FETCH_HEAD
`;

/** The certificate authority Node was given, for git to trust as well. One base64 line, or empty. */
async function extraCa() {
  const file = process.env.NODE_EXTRA_CA_CERTS;
  return file ? (await readFile(file)).toString("base64") : "";
}

/** `dir` runs the script in a further repository's folder instead of the workspace itself. */
export type GitCommand = { projectId: string; script: string; args: string[]; token: string; dir?: string };

/** Runs one script in a short-lived git container that mounts the project volume. */
export async function runGit({ projectId, script, args, token, dir }: GitCommand, config = sandboxConfig()) {
  const names = sandboxNames(projectId);
  const docker = await dockerFor(projectId, config);
  const container = `plenum-git-${projectId.toLowerCase()}`;
  const Labels = { "plenum.project": projectId };
  await docker.call("POST", "/volumes/create", { Name: names.volume, Labels });
  await docker.call("POST", `/containers/create?name=${container}`, {
    Image: config.image,
    // Exits by itself if the app dies before removing it.
    Cmd: ["sleep", String(TIMEOUT_SECONDS + 30)],
    User: "node",
    WorkingDir: WORKSPACE,
    Labels,
    HostConfig: {
      AutoRemove: true,
      Mounts: [{ Type: "volume", Source: names.volume, Target: WORKSPACE }],
      Init: true,
      Memory: config.memoryBytes,
      PidsLimit: 512,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges"],
    },
  });
  try {
    await docker.call("POST", `/containers/${container}/start`);
    return await docker.exec(
      container,
      {
        Cmd: ["timeout", "--signal=KILL", `${TIMEOUT_SECONDS}s`, "sh", "-c", script, "git", ...args],
        WorkingDir: dir ? `${WORKSPACE}/${dir}` : WORKSPACE,
      },
      {
        stdin: Buffer.from(`${token}\n${await extraCa()}\n`),
        maxOutputBytes: 8192,
        signal: AbortSignal.timeout((TIMEOUT_SECONDS + 15) * 1000),
      },
    );
  } finally {
    // 409: AutoRemove is already removing it.
    await docker.call("DELETE", `/containers/${container}?force=true`, undefined, [404, 409]);
  }
}

export type CloneRequest = {
  projectId: string;
  url: string;
  baseBranch: string;
  workingBranch: string;
  token: string;
  /** Leaves a volume that already has a repository as it is. */
  keep?: boolean;
};

/** Fills the project's empty volume. */
export async function cloneRepository(request: CloneRequest, config = sandboxConfig()) {
  const { projectId, url, baseBranch, workingBranch, token, keep } = request;
  const script = keep ? `[ -d .git ] && exit 0\n${CLONE_SCRIPT}` : CLONE_SCRIPT;
  const result = await runGit({ projectId, script, args: [url, baseBranch, workingBranch], token }, config);
  if (result.exitCode !== 0) {
    throw new Error(msg(`Clone failed (${result.exitCode}): ${result.stderr.toString().trim()}`));
  }
}
