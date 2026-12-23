/** The other forges a server can offer besides GitHub, as the administrator set them up. */
export type ForgeId = "github" | "gitlab" | "gitea";
export type OtherForge = Exclude<ForgeId, "github">;

export const OTHER_FORGES: OtherForge[] = ["gitlab", "gitea"];
export const FORGE_NAMES: Record<ForgeId, string> = { github: "GitHub", gitlab: "GitLab", gitea: "Gitea" };

export type ForgeConfig = { url: string; clientId: string; clientSecret: string };

export const isOtherForge = (value: unknown): value is OtherForge => OTHER_FORGES.includes(value as OtherForge);

/** Null while the forge is not set up. GitLab's address defaults to gitlab.com; Gitea's has no default. */
export function forgeConfig(forge: OtherForge, env: Record<string, string | undefined> = process.env): ForgeConfig | null {
  const prefix = forge.toUpperCase();
  const url = (env[`${prefix}_URL`] || (forge === "gitlab" ? "https://gitlab.com" : "")).replace(/\/+$/, "");
  const clientId = env[`${prefix}_CLIENT_ID`];
  const clientSecret = env[`${prefix}_CLIENT_SECRET`];
  return url && clientId && clientSecret ? { url, clientId, clientSecret } : null;
}

export const configuredForges = () => OTHER_FORGES.filter((forge) => forgeConfig(forge));

export function requireForge(forge: OtherForge) {
  const config = forgeConfig(forge);
  if (!config) throw new Error(`${FORGE_NAMES[forge]} is not set up on this server.`);
  return config;
}

/** Where git clones, fetches and pushes a project's repository. */
export function cloneUrl(forge: string | undefined, repository: string) {
  const base = isOtherForge(forge) ? requireForge(forge).url : "https://github.com";
  return `${base}/${repository}.git`;
}
