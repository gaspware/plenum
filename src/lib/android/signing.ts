/** A project's Android signing key, stored encrypted, and signing what its tasks built. Server only. */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { androidKeys } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { workspacePath, WORKSPACE } from "@/sandbox/paths";
import { checkKeystore, generateKeystore, MAX_APP_BYTES, signApp, SigningError, type Keystore } from "@/sandbox/signer";
import { msg } from "@/lib/i18n";

const purpose = (projectId: string) => `android-key:${projectId}`;
export const ALIAS = /^[A-Za-z0-9][\w.-]{0,63}$/;
export const MAX_KEYSTORE_BYTES = 100 * 1024;

export async function keyAlias(db: Db, projectId: string) {
  const [row] = await db.select({ alias: androidKeys.alias }).from(androidKeys).where(eq(androidKeys.projectId, projectId));
  return row?.alias ?? null;
}

export async function loadKey(db: Db, projectId: string): Promise<Keystore | null> {
  const [row] = await db.select().from(androidKeys).where(eq(androidKeys.projectId, projectId));
  if (!row) return null;
  const { data, storePassword, keyPassword } = JSON.parse(decrypt(row.secret, purpose(projectId)));
  return { data: Buffer.from(data, "base64"), storePassword, keyPassword, alias: row.alias };
}

/** Never replaces: losing a key means an installed app cannot be updated. Delete it first. */
async function store(db: Db, projectId: string, key: Keystore) {
  const secret = encrypt(JSON.stringify({
    data: key.data.toString("base64"), storePassword: key.storePassword, keyPassword: key.keyPassword,
  }), purpose(projectId));
  const added = await db.insert(androidKeys).values({ projectId, secret, alias: key.alias })
    .onConflictDoNothing().returning({ projectId: androidKeys.projectId });
  if (!added.length) throw new SigningError(msg("This project already has a key."));
}

export async function createKey(db: Db, projectId: string) {
  await store(db, projectId, await generateKeystore("upload", randomBytes(18).toString("base64url")));
}

export async function importKey(db: Db, projectId: string, key: Keystore) {
  const password = (p: string) => p.length >= 1 && p.length <= 200 && !/[\r\n\0]/.test(p);
  if (!ALIAS.test(key.alias) || !password(key.storePassword) || !password(key.keyPassword)
    || !key.data.length || key.data.length > MAX_KEYSTORE_BYTES) {
    throw new SigningError(msg("Check the file, the alias and the passwords."));
  }
  await checkKeystore(key);
  await store(db, projectId, key);
}

export async function deleteKey(db: Db, projectId: string) {
  await db.delete(androidKeys).where(eq(androidKeys.projectId, projectId));
}

type Sandbox = {
  exec(id: string, command: string[], options?: { maxOutputBytes?: number; stdin?: Buffer }):
    Promise<{ exitCode: number; stdout: Buffer; truncated: boolean }>;
};

/** Signs a built file of the checkout and puts the result in outputs/signed/. Returns its path. */
export async function signOutput(db: Db, sandbox: Sandbox, projectId: string, checkout: string, path: string) {
  const relative = workspacePath(path);
  const kind = /\.(apk|aab)$/i.exec(relative)?.[1].toLowerCase() as "apk" | "aab" | undefined;
  if (!kind) throw new SigningError(msg("Only .apk and .aab files are signed."));
  const key = await loadKey(db, projectId);
  if (!key) throw new SigningError(msg("Add a signing key first."));
  const app = await sandbox.exec(checkout, ["sh", "-c", 'cd "$0" && cat -- "$1"', WORKSPACE, relative],
    { maxOutputBytes: MAX_APP_BYTES });
  if (app.exitCode !== 0 || app.truncated) throw new SigningError(msg("Could not read the file, or it is over 200 MB."));
  const signed = await signApp(app.stdout, kind, key);
  const name = relative.split("/").at(-1)!.replace(/(-unsigned)?\.(apk|aab)$/i, "");
  const target = `outputs/signed/${name}.${kind}`;
  const written = await sandbox.exec(checkout,
    ["sh", "-c", 'cd "$0" && mkdir -p outputs/signed && head -c "$2" > "$1"', WORKSPACE, target, String(signed.length)],
    { stdin: signed });
  if (written.exitCode !== 0) throw new SigningError(msg("Could not save the signed file."));
  return target;
}
