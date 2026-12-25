/** What a project can choose for its sandbox: an image and services beside it. Safe to use in the browser. */

/** Microsoft's dev container images: Debian based, with git and the language's usual tools. */
export const IMAGE_PRESETS = [
  { label: "Go", image: "mcr.microsoft.com/devcontainers/go:1" },
  { label: "Rust", image: "mcr.microsoft.com/devcontainers/rust:1" },
  { label: "Java 21", image: "mcr.microsoft.com/devcontainers/java:21" },
  { label: ".NET 10", image: "mcr.microsoft.com/devcontainers/dotnet:10.0" },
  { label: "Ruby", image: "mcr.microsoft.com/devcontainers/ruby:3" },
];

/** Not a Docker image: Plenum's own, built with the Android SDK, with more memory. See androidConfig. */
export const ANDROID_IMAGE = "android";

export const ANDROID_NOTE =
  "This project builds Android apps. `android-build start apk` (or `aab`) in the app's folder, then `android-build wait` " +
  "until it finishes; the result is in outputs/android/. Do not create or ask for signing keys: the user signs the file in " +
  "the Outputs tab. For Google Play graphics and texts, write store/kit.json and store/listing/en-US/*.txt, then run " +
  "`store-kit` (its header in /usr/local/bin/store-kit says the format).";

/** Each runs as its image's own unprivileged user. The password only has to exist: nothing but the project's sandbox can reach them. */
export const SERVICES = {
  postgres: {
    label: "PostgreSQL 17", image: "postgres:17-alpine", user: "postgres", data: "/var/lib/postgresql/data",
    aliases: ["postgres"], ready: ["pg_isready", "-h", "127.0.0.1", "-U", "app"],
    env: ["POSTGRES_USER=app", "POSTGRES_PASSWORD=app", "POSTGRES_DB=app"], cmd: undefined,
  },
  mariadb: {
    label: "MariaDB 11 (MySQL compatible)", image: "mariadb:11", user: "mysql", data: "/var/lib/mysql",
    aliases: ["mariadb", "mysql"], ready: ["healthcheck.sh", "--connect", "--innodb_initialized"],
    env: ["MARIADB_USER=app", "MARIADB_PASSWORD=app", "MARIADB_DATABASE=app", "MARIADB_ROOT_PASSWORD=app"], cmd: undefined,
  },
  redis: {
    label: "Redis 7", image: "redis:7-alpine", user: "redis", data: "/data",
    aliases: ["redis"], ready: ["redis-cli", "ping"], env: [], cmd: undefined,
  },
};

export type ServiceId = keyof typeof SERVICES;
export const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];
export const isServiceId = (value: unknown): value is ServiceId => SERVICE_IDS.includes(value as ServiceId);

/** What the project's sandbox is told about its services. */
export function serviceEnv(services: ServiceId[]): string[] {
  const env: string[] = [];
  if (services.includes("postgres")) {
    env.push("DATABASE_URL=postgresql://app:app@postgres:5432/app", "PGHOST=postgres", "PGUSER=app", "PGPASSWORD=app", "PGDATABASE=app");
  }
  if (services.includes("mariadb")) {
    const url = "mysql://app:app@mariadb:3306/app";
    if (!services.includes("postgres")) env.push(`DATABASE_URL=${url}`);
    env.push(`MYSQL_URL=${url}`, "MYSQL_HOST=mariadb", "MYSQL_PWD=app");
  }
  if (services.includes("redis")) env.push("REDIS_URL=redis://redis:6379", "REDIS_HOST=redis");
  if (services.length) env.push(`PLENUM_SERVICES=${services.join(",")}`);
  return env;
}

const REGISTRIES = ["docker.io", "ghcr.io", "mcr.microsoft.com", "quay.io", "public.ecr.aws", "registry.gitlab.com"];
const REFERENCE = /^[a-z0-9]+([._\/-]+[a-z0-9]+)*(:\d+\/[a-z0-9._\/-]+)?(:[\w][\w.-]{0,127})?(@sha256:[0-9a-f]{64})?$/;

/**
 * Why an image may not be used, or null. The Docker host does the pulling and can reach private
 * addresses, so only known public registries, and those the operator adds, are allowed.
 */
export function imageProblem(reference: string, extra = ""): string | null {
  if (reference.length > 255 || !REFERENCE.test(reference)) return "Not a Docker image name.";
  const [first, ...rest] = reference.split("/");
  const registry = rest.length && (/[.:]/.test(first) || first === "localhost") ? first : "docker.io";
  const allowed = [...REGISTRIES, ...extra.split(/[\s,]+/).filter(Boolean)];
  return allowed.includes(registry) ? null : `Images may come from: ${allowed.join(", ")}.`;
}

/** Tells Plenum's agents what runs beside the sandbox. */
export function serviceNote(services: ServiceId[]) {
  if (!services.length) return undefined;
  return `This project has ${services.map((id) => SERVICES[id].label).join(", ")} running beside the sandbox, ` +
    `for development only. The connection details are in the environment (${serviceEnv(services).map((v) => v.split("=")[0]).join(", ")}).`;
}

export const DOCKER_ENV = ["DOCKER_HOST=tcp://docker:2375"];

export const DOCKER_NOTE = "A Docker daemon of this project's own runs beside the sandbox, and `docker` and `docker compose` use it. " +
  "Published ports are on the host `docker`, not on localhost. Bind mounts of paths under /workspace work.";

/** The PHP versions in Plenum's own sandbox image. */
export const PHP_VERSIONS = ["8.2", "8.3", "8.4", "8.5"];

/** The versions a project's tests run on. None for an image of its own, which has only its own PHP. */
export const testVersions = (project: { phpVersions?: string[] | null; sandboxImage?: string | null }) =>
  project.sandboxImage ? [] : PHP_VERSIONS.filter((v) => project.phpVersions?.includes(v));

/** The command that runs `command` on each version, one at a time. */
export const onPhpVersions = (command: string, versions: string[]) =>
  versions.length ? `php-each ${versions.join(",")} '${command.replaceAll("'", `'\\''`)}'` : command;
