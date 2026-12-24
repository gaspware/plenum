const required = ["DATABASE_URL", "APP_URL", "APP_ENCRYPTION_KEY"] as const;

export type Provider = "github" | "gitlab" | "gitea";

/** The usernames that may sign in with a provider without the owner's approval. */
export function allowedLogins(value = process.env.ALLOWED_GITHUB_LOGINS ?? "") {
  return new Set(value.split(",").map((login) => login.trim().toLowerCase()).filter(Boolean));
}

export const allowedForgeLogins = (provider: "gitlab" | "gitea") =>
  allowedLogins(process.env[`ALLOWED_${provider.toUpperCase()}_LOGINS`] ?? "");

export const githubSignIn = (env: Record<string, string | undefined> = process.env) =>
  Boolean(env.GITHUB_APP_CLIENT_ID && env.GITHUB_APP_CLIENT_SECRET);

/** Names of the variables that still keep sign-in closed. */
export function missingSignInConfig(env: Record<string, string | undefined> = process.env) {
  return required.filter((name) =>
    name === "APP_ENCRYPTION_KEY" ? (env[name]?.length ?? 0) < 32 : !env[name]);
}

/** Absolute URL on the public origin; the request URL is the container's behind Coolify. */
export function appUrl(path: string) {
  return new URL(path, process.env.APP_URL);
}
