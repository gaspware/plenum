/** Reads the parts of a devcontainer.json that a sandbox can honour. */
export type DevSetup = { state: "running" | "ok" | "failed"; at: string; log: string; ignored: string[] };

export const FILES = [".devcontainer/devcontainer.json", ".devcontainer.json"];
const STEPS = ["onCreateCommand", "updateContentCommand", "postCreateCommand", "postStartCommand"] as const;
/** These need a custom image or root, which sandboxes do not have. */
const UNSUPPORTED = ["image", "build", "dockerFile", "dockerComposeFile", "features"] as const;

export type Plan = { steps: { name: string; command: string[] }[]; env: string[]; ignored: string[] };

/** JSON with comments and trailing commas. */
export function parseJsonc(text: string): unknown {
  const strings = /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  const bare = text.replace(strings, (_, kept) => kept ?? "");
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, kept) => kept ?? ""));
}

function command(value: unknown): string[] | null {
  if (typeof value === "string") return value.trim() ? ["sh", "-c", value] : null;
  return Array.isArray(value) && value.length && value.every((v) => typeof v === "string") ? value : null;
}

export function setupPlan(text: string): Plan {
  const config = parseJsonc(text) as Record<string, unknown>;
  if (!config || typeof config !== "object") throw new Error("devcontainer.json is not an object.");
  const steps = STEPS.flatMap((name) => {
    const value = config[name];
    // An object holds several named commands.
    const many = value && typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value).map(([key, v]) => [`${name}.${key}`, v] as const)
      : [[name, value] as const];
    return many.flatMap(([label, v]) => {
      const found = command(v);
      return found ? [{ name: label, command: found }] : [];
    });
  });
  const env = new Map<string, string>();
  for (const source of [config.containerEnv, config.remoteEnv]) {
    for (const [name, value] of Object.entries(source ?? {})) {
      // ${localEnv:…} and friends refer to a machine that is not here.
      if (/^[A-Za-z_]\w*$/.test(name) && typeof value === "string" && !value.includes("${")) env.set(name, value);
    }
  }
  return {
    steps, env: [...env].map(([k, v]) => `${k}=${v}`),
    ignored: UNSUPPORTED.filter((key) => config[key] !== undefined),
  };
}
