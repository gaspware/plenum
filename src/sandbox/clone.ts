/** Git commands that need a token run here, never in the sandbox. */
import { sandboxConfig } from "./config";
import { Docker } from "./docker";
import { sandboxNames } from "./index";
import { WORKSPACE } from "./paths";

const TIMEOUT_SECONDS = 590;

/**
 * The token arrives on stdin and reaches git only through the environment,
 * so it is in no argument list, container setting, or file.
 */
const AUTH = `
set -eu
IFS= read -r token
export HOME=/tmp GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
if [ -n "$token" ]; then
  basic=$(printf 'x-access-token:%s' "$token" | base64 | tr -d '\\n')
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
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

export type GitCommand = { projectId: string; script: string; args: string[]; token: string };

/** Runs one script in a short-lived git container that mounts the project volume. */
export async function runGit({ projectId, script, args, token }: GitCommand, config = sandboxConfig()) {
  const names = sandboxNames(projectId);
  const docker = new Docker(config.dockerHost);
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
      { Cmd: ["timeout", "--signal=KILL", `${TIMEOUT_SECONDS}s`, "sh", "-c", script, "git", ...args], WorkingDir: WORKSPACE },
      {
        stdin: Buffer.from(`${token}\n`),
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
};

/** Fills the project's empty volume. */
export async function cloneRepository(request: CloneRequest, config = sandboxConfig()) {
  const { projectId, url, baseBranch, workingBranch, token } = request;
  const result = await runGit({ projectId, script: CLONE_SCRIPT, args: [url, baseBranch, workingBranch], token }, config);
  if (result.exitCode !== 0) {
    throw new Error(`Clone failed (${result.exitCode}): ${result.stderr.toString().trim()}`);
  }
}
