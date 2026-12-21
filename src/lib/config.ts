const required = [
  "DATABASE_URL",
  "APP_URL",
  "APP_ENCRYPTION_KEY",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "ALLOWED_GITHUB_LOGINS",
] as const;

export function allowedLogins(value = process.env.ALLOWED_GITHUB_LOGINS ?? "") {
  return new Set(value.split(",").map((login) => login.trim().toLowerCase()).filter(Boolean));
}

/** Names of the variables that still keep sign-in closed. */
export function missingSignInConfig(env: Record<string, string | undefined> = process.env) {
  return required.filter((name) => {
    if (name === "ALLOWED_GITHUB_LOGINS") return allowedLogins(env[name] ?? "").size === 0;
    if (name === "APP_ENCRYPTION_KEY") return (env[name]?.length ?? 0) < 32;
    return !env[name];
  });
}

/** Absolute URL on the public origin; the request URL is the container's behind Coolify. */
export function appUrl(path: string) {
  return new URL(path, process.env.APP_URL);
}
