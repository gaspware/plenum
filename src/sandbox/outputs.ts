/** Files a task has built, for downloading: whatever is in the workspace's build folders. */
import type { Duplex } from "node:stream";

import { WORKSPACE, workspacePath } from "./paths";
import { msg } from "@/lib/i18n";

export type Output = { path: string; size: number; mtime: number };
export type Outputs = { files: Output[]; folders: string[]; truncated: boolean };

/**
 * Folders that conventionally hold what a build makes, at most three levels down. Of Rust's and
 * Maven's `target` only the finished files count, not the thousands of intermediate ones.
 */
export const LIST_OUTPUTS = `const fs=require("fs"),path=require("path");
const root=process.argv[1],max=+process.argv[2],files=[],folders=[];let truncated=false;
const WANTED=/^(outputs?|dist|build|out|releases?|artifacts)$/,SKIP=/^(node_modules|vendor|\\..*)$/;
const read=d=>{try{return fs.readdirSync(path.join(root,d),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)}catch{return[]}};
function add(p){if(files.length>=max){truncated=true;return}
try{const s=fs.statSync(path.join(root,p));files.push({path:p,size:s.size,mtime:Math.round(s.mtimeMs)})}catch{}}
function collect(d,depth){for(const e of read(d)){const p=d+"/"+e.name;
if(e.isFile())add(p);else if(e.isDirectory()&&!SKIP.test(e.name)&&depth<8&&!truncated)collect(p,depth+1)}}
function folder(d,direct){const before=files.length;
if(direct){for(const e of read(d))if(e.isFile()&&!/^\\.|\\.d$/.test(e.name))add(d+"/"+e.name)}else collect(d,0);
if(files.length>before)folders.push(d)}
function walk(d,depth){for(const e of read(d||".")){if(!e.isDirectory()||SKIP.test(e.name))continue;const p=d?d+"/"+e.name:e.name;
if(WANTED.test(e.name))folder(p);
else if(e.name==="target"){folder(p,true);folder(p+"/release",true)}
else if(e.name==="bin")folder(p+"/Release");
else if(depth<2)walk(p,depth+1)}}
walk("",0);console.log(JSON.stringify({files,folders,truncated}));`;

/** Streams a file as it is, or a folder as a .tar.gz. */
const SEND = `cd "$0" || exit 1; if [ -d "$1" ]; then exec tar -czf - -C "$(dirname -- "$1")" -- "$(basename -- "$1")"; else exec cat -- "$1"; fi`;

type Sandbox = {
  exec(id: string, command: string[]): Promise<{ exitCode: number; stdout: Buffer }>;
  stream(id: string, command: string[]): Promise<Duplex>;
};

export async function listOutputs(sandbox: Pick<Sandbox, "exec">, checkout: string): Promise<Outputs> {
  const result = await sandbox.exec(checkout, ["node", "-e", LIST_OUTPUTS, WORKSPACE, "500"]);
  if (result.exitCode !== 0) throw new Error(msg("Could not list the outputs."));
  return JSON.parse(result.stdout.toString()) as Outputs;
}

/** Null when there is nothing at `path`. */
export async function openOutput(sandbox: Sandbox, checkout: string, path: string) {
  const relative = workspacePath(path);
  const test = await sandbox.exec(checkout, ["sh", "-c", 'cd "$0" && if [ -d "$1" ]; then echo d; elif [ -f "$1" ]; then echo f; fi', WORKSPACE, relative]);
  const kind = test.stdout.toString().trim();
  if (!kind) return null;
  const name = relative === "." ? "workspace" : relative.split("/").at(-1)!;
  return {
    name: kind === "d" ? `${name}.tar.gz` : name,
    stream: await sandbox.stream(checkout, ["sh", "-c", SEND, WORKSPACE, relative]),
  };
}

/** A built file's bytes, for sending on. Null when there is no such file or it is larger than `max`. */
export async function readOutput(sandbox: Sandbox, checkout: string, path: string, max: number) {
  const output = await openOutput(sandbox, checkout, path);
  if (!output) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of output.stream) {
    size += (chunk as Buffer).length;
    if (size > max) {
      output.stream.destroy();
      return null;
    }
    chunks.push(chunk as Buffer);
  }
  return { name: output.name, data: Buffer.concat(chunks) };
}
