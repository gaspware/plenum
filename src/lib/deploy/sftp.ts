/** Deploys by SFTP. The login stays on the server: no agent or sandbox ever sees it. */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { posix } from "node:path";

import { eq } from "drizzle-orm";
import { Client, type SFTPWrapper } from "ssh2";

import type { Db } from "@/db";
import { sftpTargets } from "@/db/schema";
import { BlockedAddressError, isAllowed, isPublicAddress } from "@/lib/agents/guarded-fetch";
import { decrypt, encrypt } from "@/lib/crypto";

import { UploadError, type LocalFile } from "./sftp-files";
import { msg } from "@/lib/i18n";

export type Target = typeof sftpTargets.$inferSelect;
type Login = { password?: string; privateKey?: string; passphrase?: string };

const purpose = (projectId: string) => `sftp:${projectId}`;

export async function getTarget(db: Db, projectId: string): Promise<Target | null> {
  const [row] = await db.select().from(sftpTargets).where(eq(sftpTargets.projectId, projectId));
  return row ?? null;
}

/** Without the login, which is never sent back. */
export const publicTarget = ({ host, port, username, auth, hostKey, folder, remoteDir, exclude }: Target) =>
  ({ host, port, username, auth, hostKey, folder, remoteDir, exclude });

export type PublicTarget = ReturnType<typeof publicTarget>;

export type TargetInput = Omit<PublicTarget, "hostKey"> & { secret?: string; passphrase?: string };

/**
 * A kept login and confirmed host key stay only while the server and user are the same, so that
 * a stored password is never sent anywhere it was not typed for.
 */
export async function saveTarget(db: Db, projectId: string, input: TargetInput) {
  const { secret, passphrase, ...target } = input;
  const old = await getTarget(db, projectId);
  const same = old && old.host === target.host && old.port === target.port && old.username === target.username;
  if (!secret && !(same && old.auth === target.auth)) throw new UploadError(msg("Enter the password or private key."));
  const login: Login = target.auth === "key" ? { privateKey: secret, passphrase: passphrase || undefined } : { password: secret };
  const values = {
    ...target, projectId,
    secret: secret ? encrypt(JSON.stringify(login), purpose(projectId)) : old!.secret,
    hostKey: same ? old.hostKey : null,
  };
  await db.insert(sftpTargets).values(values).onConflictDoUpdate({ target: sftpTargets.projectId, set: values });
}

export const trustHost = (db: Db, projectId: string, hostKey: string) =>
  db.update(sftpTargets).set({ hostKey }).where(eq(sftpTargets.projectId, projectId));

export const removeTarget = (db: Db, projectId: string) => db.delete(sftpTargets).where(eq(sftpTargets.projectId, projectId));

export const fingerprint = (key: Buffer) => `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;

/** The address to connect to: public, unless the operator has allowed it. */
export async function resolveHost(host: string, port: number) {
  const name = isIP(host) === 6 ? `[${host}]` : host;
  const found = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => {
    throw new UploadError(msg(`Could not find ${host}.`));
  })).map((a) => a.address);
  if (!isAllowed(new URL(`http://${name}:${port}`)) && !found.every(isPublicAddress)) {
    throw new BlockedAddressError(`${name}:${port}`);
  }
  return found[0];
}

/** The server's key fingerprint. Stops before logging in, so no login is sent. */
export async function readHostKey(host: string, port: number) {
  const address = await resolveHost(host, port);
  return new Promise<string>((resolve, reject) => {
    const client = new Client();
    client.on("error", () => reject(new UploadError(msg(`Could not reach an SSH server at ${host}:${port}.`))));
    client.connect({
      host: address, port, username: "plenum", readyTimeout: 20_000,
      hostVerifier: (key: Buffer) => {
        resolve(fingerprint(key));
        return false;
      },
    });
  });
}

/** Runs `task` on a connection to the server whose key the user confirmed, and to no other. */
async function withSftp<T>(target: Target, task: (sftp: SFTPWrapper) => Promise<T>): Promise<T> {
  const { host, port, username, hostKey, projectId } = target;
  if (!hostKey) throw new UploadError(msg("Check and confirm the server's key first."));
  const login = JSON.parse(decrypt(target.secret, purpose(projectId))) as Login;
  const address = await resolveHost(host, port);
  const client = new Client();
  let changed = "";
  try {
    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      client.on("ready", () => client.sftp((error, found) => (error ? reject(error) : resolve(found))));
      client.on("error", reject);
      client.on("close", () => reject(new Error(msg("The server closed the connection."))));
      // Many web hosts ask for the password this way.
      client.on("keyboard-interactive", (_, __, ___, prompts, finish) => finish(prompts.map(() => login.password ?? "")));
      client.connect({
        host: address, port, username, ...login, tryKeyboard: Boolean(login.password), readyTimeout: 20_000,
        keepaliveInterval: 15_000,
        hostVerifier: (key: Buffer) => {
          const found = fingerprint(key);
          if (found !== hostKey) changed = found;
          return found === hostKey;
        },
      });
    });
    return await task(sftp);
  } catch (error) {
    if (changed) {
      throw new UploadError(msg(`The server's key has changed to ${changed}. Nothing was sent. Check with your host, then confirm the key again.`));
    }
    if (error instanceof UploadError) throw error;
    throw new UploadError(msg(`SFTP failed: ${error instanceof Error ? error.message : "unknown error"}`));
  } finally {
    client.end();
  }
}

type Callback<T> = (error: Error | null | undefined, value: T) => void;
const call = <T>(run: (done: Callback<T>) => void) =>
  new Promise<T>((resolve, reject) => run((error, value) => (error ? reject(error) : resolve(value))));

const NO_SUCH_FILE = 2;

/** The names in a directory, or null when there is none. */
const names = (sftp: SFTPWrapper, dir: string) =>
  call<{ filename: string }[]>((done) => sftp.readdir(dir, done)).then(
    (list) => new Set(list.map((e) => e.filename)),
    (error: Error & { code?: number }) => {
      if (error.code === NO_SUCH_FILE) return null;
      throw error;
    },
  );

async function existing(sftp: SFTPWrapper, root: string, files: LocalFile[]) {
  const dirs = new Map<string, Set<string> | null>();
  const found = new Set<string>();
  for (const { path } of files) {
    const dir = posix.join(root, posix.dirname(path));
    if (!dirs.has(dir)) dirs.set(dir, await names(sftp, dir));
    if (dirs.get(dir)?.has(posix.basename(path))) found.add(path);
  }
  return found;
}

/** Changes when the files or where they go do, so that what was confirmed is what is sent. */
export const digest = (target: Target, files: LocalFile[]) =>
  createHash("sha256")
    .update(JSON.stringify([target.host, target.port, target.username, target.remoteDir, files.map((f) => [f.path, f.sha])]))
    .digest("hex");

/** What an upload would do. Changes nothing on the server. */
export async function preview(target: Target, files: LocalFile[]) {
  const found = await withSftp(target, (sftp) => existing(sftp, target.remoteDir, files));
  return {
    digest: digest(target, files),
    files: files.map((f) => ({ path: f.path, size: f.content.length, overwrites: found.has(f.path) })),
  };
}

export type Preview = Awaited<ReturnType<typeof preview>>;

async function makeDir(sftp: SFTPWrapper, dir: string, made: Set<string>) {
  if (dir === "." || dir === "/" || made.has(dir)) return;
  if ((await names(sftp, dir)) === null) {
    await makeDir(sftp, posix.dirname(dir), made);
    await call<void>((done) => sftp.mkdir(dir, done as (error?: Error | null) => void));
  }
  made.add(dir);
}

/** Writes every file, over what is there. Nothing on the server is removed. */
export function upload(target: Target, files: LocalFile[]) {
  return withSftp(target, async (sftp) => {
    const made = new Set<string>();
    let done = 0;
    for (const { path, content } of files) {
      const to = posix.join(target.remoteDir, path);
      try {
        await makeDir(sftp, posix.dirname(to), made);
        await call<void>((finish) => sftp.writeFile(to, content, finish as (error?: Error | null) => void));
      } catch (error) {
        throw new UploadError(msg(`Stopped at ${path} after ${done} of ${files.length} files: ${(error as Error).message}`));
      }
      done++;
    }
    return done;
  });
}
