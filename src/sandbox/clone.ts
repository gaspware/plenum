/** Git commands that need a token run here, never in the sandbox. */
import { sandboxConfig } from "./config";
import { Docker } from "./docker";
import { sandboxNames } from "./index";
import { WORKSPACE } from "./paths";

const TIMEOUT_SECONDS = 590;

/**
 * Clones into the current directory and creates the working branch.
 * The token arrives on stdin and reaches git only through the environment,
 * so it is in no argument list, container setting, or file.
 */
export const CLONE_SCRIPT = `
set -eu
IFS= read -r token
export HOME=/tmp GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
if [ -n "$token" ]; then
  basic=$(printf 'x-access-token:%s' "$token" | base64 | tr -d '\\n')
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  export GIT_CONFIG_VALUE_0="Authorization: Basic $basic"
fi
git -c core.hooksPath=/dev/null clone --quiet --branch "$2" -- "$1" .
git -c core.hooksPath=/dev/null switch --quiet -c "$3"
`;

export type CloneRequest = {
  projectId: string;
  url: string;
  baseBranch: string;
  workingBranch: string;
  token: string;
};

/** Fills the project's empty volume from a short-lived git container. */
export async function cloneRepository(request: CloneRequest, config = sandboxConfig()) {
  const names = sandboxNames(request.projectId);
  const docker = new Docker(config.dockerHost);
  const container = `plenum-git-${request.projectId.toLowerCase()}`;
  const Labels = { "plenum.project": request.projectId };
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
    const script = ["sh", "-c", CLONE_SCRIPT, "clone", request.url, request.baseBranch, request.workingBranch];
    const result = await docker.exec(
      container,
      { Cmd: ["timeout", "--signal=KILL", `${TIMEOUT_SECONDS}s`, ...script], WorkingDir: WORKSPACE },
      {
        stdin: Buffer.from(`${request.token}\n`),
        maxOutputBytes: 8192,
        signal: AbortSignal.timeout((TIMEOUT_SECONDS + 15) * 1000),
      },
    );
    if (result.exitCode !== 0) {
      throw new Error(`Clone failed (${result.exitCode}): ${result.stderr.toString().trim()}`);
    }
  } finally {
    // 409: AutoRemove is already removing it.
    await docker.call("DELETE", `/containers/${container}?force=true`, undefined, [404, 409]);
  }
}
