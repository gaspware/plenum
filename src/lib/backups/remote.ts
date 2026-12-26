/** A copy of each backup in S3-compatible storage. Settings are a file in BACKUP_DIR, the secret encrypted. */
import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { decrypt, encrypt } from "@/lib/crypto";
import { msg } from "@/lib/i18n";

export type Remote = {
  /** Such as https://s3.eu-central-1.amazonaws.com. The bucket goes in the path. */
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
};

const CONTEXT = "backup-s3";
const file = () => path.join(/* turbopackIgnore: true */ process.env.BACKUP_DIR || path.join(process.cwd(), ".backups"), "s3.json");

export async function getRemote(): Promise<Remote | null> {
  const text = await readFile(file(), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!text) return null;
  const saved = JSON.parse(text) as Remote;
  return { ...saved, secretAccessKey: decrypt(saved.secretAccessKey, CONTEXT) };
}

/** A blank secret keeps the saved one. False when something is missing or the endpoint is no URL. */
export async function saveRemote(input: Remote) {
  const secret = input.secretAccessKey || (await getRemote())?.secretAccessKey;
  const url = URL.canParse(input.endpoint) ? new URL(input.endpoint) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.search) return false;
  if (!secret || !input.accessKeyId || !/^[a-z0-9][a-z0-9._-]{1,62}$/i.test(input.bucket)) return false;
  const value = {
    ...input,
    endpoint: url.href.replace(/\/+$/, ""),
    region: input.region || "us-east-1",
    prefix: input.prefix.replace(/^\/+|\/+$/g, ""),
    secretAccessKey: encrypt(secret, CONTEXT),
  };
  await mkdir(path.dirname(file()), { recursive: true, mode: 0o700 });
  await writeFile(`${file()}.partial`, JSON.stringify(value), { mode: 0o600 });
  await rename(`${file()}.partial`, file());
  return true;
}

export const removeRemote = () => rm(file(), { force: true });

const sha256 = (data: string) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
const encode = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** AWS Signature Version 4. Returns the headers to send, the authorization among them. */
export function sign(
  method: string, url: URL, headers: Record<string, string>, payloadHash: string,
  { accessKeyId, secretAccessKey, region }: Pick<Remote, "accessKeyId" | "secretAccessKey" | "region">, now = new Date(),
) {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = time.slice(0, 8);
  const all: Record<string, string> = { ...headers, host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": time };
  const names = Object.keys(all).sort();
  const canonical = [
    method, url.pathname, url.search.slice(1),
    ...names.map((name) => `${name}:${all[name].trim()}`), "", names.join(";"), payloadHash,
  ].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const key = [day, region, "s3", "aws4_request"].reduce<string | Buffer>((k, part) => hmac(k, part), `AWS4${secretAccessKey}`);
  const signature = hmac(key, ["AWS4-HMAC-SHA256", time, scope, sha256(canonical)].join("\n")).toString("hex");
  return {
    ...all,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${names.join(";")},Signature=${signature}`,
  };
}

export function objectUrl(remote: Remote, name: string) {
  const key = [remote.bucket, ...remote.prefix.split("/"), name].filter(Boolean).map(encode).join("/");
  return new URL(`${remote.endpoint}/${key}`);
}

async function send(remote: Remote, method: "PUT" | "DELETE", name: string, source?: string) {
  const url = objectUrl(remote, name);
  const headers: Record<string, string> = {};
  let hash = sha256("");
  if (source) {
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(source)) digest.update(chunk);
    hash = digest.digest("hex");
    headers["content-length"] = String((await stat(source)).size);
  }
  const signed: Record<string, string> = sign(method, url, headers, hash, remote);
  // `fetch` sets it from the URL.
  delete signed.host;
  const response = await fetch(url, {
    method, headers: signed, redirect: "error", signal: AbortSignal.timeout(30 * 60_000),
    ...(source && { body: Readable.toWeb(createReadStream(source)) as ReadableStream, duplex: "half" }),
  });
  if (!response.ok) {
    const code = /<Code>([^<]+)<\/Code>/.exec(await response.text())?.[1];
    throw new Error(msg(`The storage answered ${response.status}${code ? ` (${code})` : ""}.`));
  }
}

export const upload = (remote: Remote, source: string) => send(remote, "PUT", path.basename(source), source);
export const removeObject = (remote: Remote, name: string) => send(remote, "DELETE", name);
