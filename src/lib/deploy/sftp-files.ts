/** Reads the folder to upload out of a sandbox. */
import { createHash } from "node:crypto";

import { WORKSPACE, workspacePath } from "@/sandbox/paths";
import { msg } from "@/lib/i18n";

export const MAX_FILES = 5_000;
export const MAX_BYTES = 200 * 1024 * 1024;

export type LocalFile = { path: string; content: Buffer; sha: string };

export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadError";
  }
}

/**
 * Writes each file as a JSON header line and its bytes, then `{"done":true}`. Links are not followed.
 * Hidden files stay behind (they tend to hold secrets), except the ones a web server reads.
 */
export const SEND_FILES = `const fs=require("fs"),path=require("path");
const [root,folder,rules,max,bytes]=process.argv.slice(1);
const skip=JSON.parse(rules);let count=0,size=0;
const say=o=>process.stdout.write(JSON.stringify(o)+"\\n");
const fail=m=>{say({error:m});process.exit(0)};
const hidden=n=>n==="node_modules"||(n.startsWith(".")&&n!==".htaccess"&&n!==".well-known");
let base;try{base=fs.realpathSync(path.join(root,folder));if(!fs.statSync(base).isDirectory())throw 0}catch{fail("There is no folder "+folder+" in the workspace.")}
const top=fs.realpathSync(root);if(base!==top&&!base.startsWith(top+"/"))fail("That folder leaves the workspace.");
function walk(dir){for(const e of fs.readdirSync(path.join(base,dir),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){
const p=dir?dir+"/"+e.name:e.name;if(hidden(e.name)||skip.some(s=>s===e.name||s===p))continue;
if(e.isDirectory())walk(p);else if(e.isFile()){const data=fs.readFileSync(path.join(base,p));
if(++count>+max)fail("More than "+max+" files.");if((size+=data.length)>+bytes)fail("More than "+Math.round(bytes/1048576)+" MB of files.");
say({p,n:data.length});process.stdout.write(data)}}}
walk("");say({done:true});`;

/** A relative path that stays where it is put. The sandbox is not trusted to send only these. */
export const isSafePath = (path: string) =>
  !path.includes("\0") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

export function parseFiles(data: Buffer): LocalFile[] {
  const files: LocalFile[] = [];
  let at = 0;
  for (;;) {
    const end = data.indexOf(10, at);
    if (end < 0) throw new UploadError(msg("Could not read the files."));
    const head = JSON.parse(data.subarray(at, end).toString()) as { p?: string; n?: number; done?: boolean; error?: string };
    if (head.error) throw new UploadError(head.error);
    if (head.done) return files;
    at = end + 1;
    if (!head.p || !isSafePath(head.p) || !(Number.isInteger(head.n) && head.n! >= 0) || at + head.n! > data.length) {
      throw new UploadError(msg("Could not read the files."));
    }
    const content = data.subarray(at, at + head.n!);
    files.push({ path: head.p, content, sha: createHash("sha256").update(content).digest("hex") });
    at += head.n!;
  }
}

export const excluded = (exclude: string) => exclude.split("\n").map((l) => l.trim().replace(/^\.?\/|\/$/g, "")).filter(Boolean);

type Sandbox = { stream(id: string, command: string[]): Promise<NodeJS.ReadableStream> };

export async function readFolder(sandbox: Sandbox, checkout: string, folder: string, exclude: string) {
  const stream = await sandbox.stream(checkout, [
    "node", "-e", SEND_FILES, WORKSPACE, workspacePath(folder), JSON.stringify(excluded(exclude)),
    String(MAX_FILES), String(MAX_BYTES),
  ]);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BYTES * 1.1) throw new UploadError(msg("Too much to upload."));
    chunks.push(chunk as Buffer);
  }
  return parseFiles(Buffer.concat(chunks));
}
