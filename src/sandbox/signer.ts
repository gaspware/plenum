/**
 * Signs Android builds in a container of its own, so that a signing key is never where an agent's code
 * runs: no network, no workspace, and removed afterwards. It only ever reads the built file.
 */
import { randomUUID } from "node:crypto";

import { androidConfig, sandboxConfig } from "./config";
import { Docker } from "./docker";
import { msg } from "@/lib/i18n";

export type Keystore = { data: Buffer; storePassword: string; keyPassword: string; alias: string };
export class SigningError extends Error {}

export const MAX_APP_BYTES = 200 * 1024 * 1024;
const BUILD_TOOLS_PATH = "/usr/local/bin:/usr/bin:/bin";

/** $0 is the key's alias. */
export const SIGN_APK = `cd /tmp/sign && zipalign -f -p 4 in aligned &&
apksigner sign --ks ks --ks-key-alias "$0" --ks-pass file:sp --key-pass file:kp --out out aligned`;
/** A bundle may carry a debug signature, which the store would refuse beside the real one. */
export const SIGN_AAB = `cd /tmp/sign && { zip -q -d in 'META-INF/*.SF' 'META-INF/*.RSA' 'META-INF/*.DSA' 'META-INF/*.EC' >/dev/null || true; } &&
jarsigner -keystore ks -storepass:file sp -keypass:file kp -sigalg SHA256withRSA -digestalg SHA-256 -signedjar out in "$0" >&2`;

type Run = (command: string[], stdin?: Buffer, maxOutputBytes?: number) => Promise<Buffer>;

async function inSigner<T>(task: (run: Run, put: (name: string, data: Buffer) => Promise<unknown>) => Promise<T>) {
  if (!androidConfig().enabled) throw new SigningError(msg("Android builds are not turned on for this server."));
  const config = sandboxConfig();
  const docker = new Docker(config.dockerHost);
  const name = `plenum-sign-${randomUUID()}`;
  try {
    await docker.call("POST", `/containers/create?name=${name}`, {
      Image: config.image,
      Cmd: ["sleep", "900"],
      User: "node",
      HostConfig: {
        NetworkMode: "none", AutoRemove: true, Init: true, Memory: 1024 ** 3, MemorySwap: 1024 ** 3,
        PidsLimit: 256, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"],
      },
    });
    await docker.call("POST", `/containers/${name}/start`);
    const run: Run = async (command, stdin, maxOutputBytes = 64 * 1024) => {
      const result = await docker.exec(name, { Cmd: command, Env: [`PATH=${BUILD_TOOLS_PATH}`] },
        { stdin, maxOutputBytes, signal: AbortSignal.timeout(300_000) });
      // The tools' messages name files and aliases, never passwords.
      if (result.exitCode !== 0) throw new SigningError(result.stderr.toString().slice(-500) || "Signing failed.");
      if (result.truncated) throw new SigningError(msg("The file is too large."));
      return result.stdout;
    };
    // The stream does not pass on an end of input, so the length says when to stop.
    const put = (file: string, data: Buffer) =>
      run(["sh", "-c", 'mkdir -p /tmp/sign && head -c "$1" > "/tmp/sign/$0"', file, String(data.length)], data);
    return await task(run, put);
  } finally {
    await docker.call("DELETE", `/containers/${name}?force=true`, undefined, [404, 409]).catch(() => {});
  }
}

async function putKey(put: (name: string, data: Buffer) => Promise<unknown>, key: Keystore) {
  await put("ks", key.data);
  await put("sp", Buffer.from(`${key.storePassword}\n`));
  await put("kp", Buffer.from(`${key.keyPassword}\n`));
}

export function signApp(app: Buffer, kind: "apk" | "aab", key: Keystore) {
  return inSigner(async (run, put) => {
    await putKey(put, key);
    await put("in", app);
    await run(["sh", "-c", kind === "apk" ? SIGN_APK : SIGN_AAB, key.alias]);
    return run(["cat", "/tmp/sign/out"], undefined, MAX_APP_BYTES + 1024 * 1024);
  });
}

/** Fails unless the passwords open the keystore and it has the alias. */
export function checkKeystore(key: Keystore) {
  return inSigner(async (run, put) => {
    await putKey(put, key);
    await run(["sh", "-c", 'keytool -list -keystore /tmp/sign/ks -storepass:file /tmp/sign/sp -alias "$0" >&2', key.alias]);
  });
}

export function generateKeystore(alias: string, password: string): Promise<Keystore> {
  return inSigner(async (run, put) => {
    await put("sp", Buffer.from(`${password}\n`));
    await run(["sh", "-c",
      'cd /tmp/sign && keytool -genkeypair -storetype PKCS12 -keyalg RSA -keysize 4096 -validity 10000 ' +
      '-dname "CN=$0" -alias "$0" -keystore ks -storepass:file sp >&2', alias]);
    const data = await run(["cat", "/tmp/sign/ks"]);
    return { data, alias, storePassword: password, keyPassword: password };
  });
}
