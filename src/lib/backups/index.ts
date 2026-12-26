/** Database backups as files in BACKUP_DIR. Kept outside the database, so restoring one never changes them. */
import { execFile } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";

import { decrypt } from "@/lib/crypto";

import { BACKUP_NAME, backupName } from "./names";
import { getRemote, removeObject, upload } from "./remote";
import { msg } from "@/lib/i18n";

const run = promisify(execFile);
const SCRATCH = "plenum_restore_test";

/** Shown after a test restore, in this order. */
export const CHECKED = [
  ["users", "Users"],
  ["projects", "Projects"],
  ["conversations", "Conversations"],
  ["run_events", "Run history entries"],
  ["project_notes", "Project memory notes"],
  ["model_keys", "Model keys"],
  ["project_variables", "Project variables"],
  ["audit_events", "Activity entries"],
] as const;

export type Trigger = "manual" | "scheduled";
export type RestoreTest = {
  at: string;
  error?: string;
  rows?: Record<string, number>;
  /** Null when the backup holds nothing encrypted to try the key on. */
  keyWorks?: boolean | null;
};
export type Backup = {
  name: string; createdAt: string; bytes: number; trigger: Trigger; test?: RestoreTest;
  /** When it reached the off-server storage, or why it did not. */
  remote?: { at: string; error?: string };
};
export type Settings = { daily: boolean; hour: number; keep: number };
export type State = { lastScheduledAt?: string; failure?: { at: string; message: string } };

export const DEFAULTS: Settings = { daily: true, hour: 3, keep: 7 };
export const MAX_KEEP = 90;

const directory = () => process.env.BACKUP_DIR || path.join(process.cwd(), ".backups");

export const backupPath = (name: string) => {
  if (!BACKUP_NAME.test(name)) throw new Error(msg("Not a backup name"));
  return path.join(/* turbopackIgnore: true */ directory(), name);
};

export async function readJson<T>(file: string): Promise<Partial<T>> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.partial`, JSON.stringify(value), { mode: 0o600 });
  await rename(`${file}.partial`, file);
}

export const inDirectory = (file: string) => path.join(/* turbopackIgnore: true */ directory(), file);

export const getSettings = async (): Promise<Settings> => ({ ...DEFAULTS, ...await readJson<Settings>(inDirectory("settings.json")) });
export const saveSettings = (settings: Settings) => writeJson(inDirectory("settings.json"), settings);
export const getState = () => readJson<State>(inDirectory("state.json")) as Promise<State>;
export const saveState = async (change: Partial<State>) => writeJson(inDirectory("state.json"), { ...await getState(), ...change });

/** Newest first. */
export async function listBackups(): Promise<Backup[]> {
  const files = await readdir(/* turbopackIgnore: true */ directory()).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const backups = await Promise.all(files.filter((name) => BACKUP_NAME.test(name)).map(async (name) => {
    const [info, meta] = await Promise.all([stat(backupPath(name)), readJson<Backup>(`${backupPath(name)}.json`)]);
    return {
      name, bytes: info.size, createdAt: meta.createdAt ?? info.mtime.toISOString(),
      trigger: meta.trigger ?? "manual", test: meta.test, remote: meta.remote,
    };
  }));
  return backups.sort((a, b) => b.name.localeCompare(a.name));
}

export async function deleteBackup(name: string) {
  await rm(backupPath(name), { force: true });
  await rm(`${backupPath(name)}.json`, { force: true });
}

/** Connection settings go in the environment, so the password is never in a process list. */
function postgresEnv(url: string): NodeJS.ProcessEnv {
  const { hostname, port, username, password, pathname, searchParams } = new URL(url);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PGHOST: decodeURIComponent(hostname) || searchParams.get("host") || "localhost",
    PGPORT: port || "5432",
    PGUSER: decodeURIComponent(username),
    PGPASSWORD: decodeURIComponent(password),
    PGDATABASE: decodeURIComponent(pathname.slice(1)),
  };
  const ssl = searchParams.get("sslmode");
  if (ssl) env.PGSSLMODE = ssl;
  return env;
}

/** The tool's own words, which name tables and causes but no credentials. */
const reason = (error: unknown) => {
  const { stderr, message, code } = error as { stderr?: string; message: string; code?: string };
  if (code === "ENOENT") return "The PostgreSQL client tools are not installed on this server.";
  return (stderr?.trim() || message).slice(0, 500);
};

export async function createBackup(url: string, trigger: Trigger, now = new Date()): Promise<Backup> {
  await mkdir(/* turbopackIgnore: true */ directory(), { recursive: true, mode: 0o700 });
  const name = backupName(now);
  const file = backupPath(name);
  try {
    // Sessions are left out: after a restore everyone signs in again.
    await run("pg_dump", ["--format=custom", "--no-owner", "--exclude-table-data=sessions", `--file=${file}.partial`], {
      env: postgresEnv(url),
    });
    await chmod(`${file}.partial`, 0o600);
    await rename(`${file}.partial`, file);
  } catch (error) {
    await rm(`${file}.partial`, { force: true });
    throw new Error(reason(error));
  }
  const meta = { createdAt: now.toISOString(), trigger };
  await writeJson(`${file}.json`, meta);
  return { name, bytes: (await stat(file)).size, ...meta };
}

/** Copies a backup off the server, when storage is set up, and records how that went. */
export async function copyOffServer(name: string, now = new Date()) {
  const remote = await getRemote();
  if (!remote) return;
  const file = backupPath(name);
  const meta = await readJson<Backup>(`${file}.json`);
  try {
    await upload(remote, file);
  } catch (error) {
    const message = `Off-server copy failed: ${(error as Error).message}`;
    await writeJson(`${file}.json`, { ...meta, remote: { at: now.toISOString(), error: message } });
    throw new Error(message);
  }
  await writeJson(`${file}.json`, { ...meta, remote: { at: now.toISOString() } });
}

/** Removes the oldest scheduled backups, here and off the server. Ones made by hand stay until deleted. */
export async function prune(keep: number) {
  const scheduled = (await listBackups()).filter((b) => b.trigger === "scheduled");
  const remote = await getRemote();
  for (const backup of scheduled.slice(keep)) {
    if (remote && backup.remote && !backup.remote.error) {
      // Kept here too until the copy is gone, so that the next run tries again.
      await removeObject(remote, backup.name);
    }
    await deleteBackup(backup.name);
  }
}

async function connect<T>(url: string, work: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

export async function countRows(url: string) {
  return connect(url, async (client) => {
    const rows: Record<string, number> = {};
    for (const [table] of CHECKED) {
      const found = await client.query("select to_regclass($1) as name", [`public.${table}`]);
      if (found.rows[0].name) rows[table] = Number((await client.query(`select count(*) from public.${table}`)).rows[0].count);
    }
    return rows;
  });
}

/** Whether APP_ENCRYPTION_KEY still opens a secret stored in the restored copy. */
async function tryKey(url: string) {
  const { rows } = await connect(url, (client) => client.query("select user_id, access_token from github_tokens limit 1"));
  if (!rows[0]) return null;
  try {
    decrypt(rows[0].access_token, `access:${rows[0].user_id}`);
    return true;
  } catch {
    return false;
  }
}

/** Restores into a throwaway database next to the live one, checks it, and drops it. */
export async function testRestore(url: string, name: string, now = new Date()): Promise<RestoreTest> {
  const file = backupPath(name);
  await stat(file);
  const scratch = new URL(url);
  if (decodeURIComponent(scratch.pathname.slice(1)) === SCRATCH) throw new Error(msg("The live database has the test database's name"));
  scratch.pathname = `/${SCRATCH}`;
  const drop = () => connect(url, (c) => c.query(`drop database if exists ${SCRATCH} with (force)`));
  const test: RestoreTest = { at: now.toISOString() };
  try {
    await drop();
    await connect(url, (c) => c.query(`create database ${SCRATCH} template template0`));
    const env = postgresEnv(scratch.href);
    await run("pg_restore", ["--no-owner", "--exit-on-error", `--dbname=${SCRATCH}`, file], { env });
    test.rows = await countRows(scratch.href);
    test.keyWorks = await tryKey(scratch.href);
  } catch (error) {
    test.error = reason(error);
  } finally {
    await drop().catch((e: Error) => console.error("Could not drop the test database:", e.message));
  }
  await writeJson(`${file}.json`, { ...await readJson<Backup>(`${file}.json`), test });
  return test;
}
