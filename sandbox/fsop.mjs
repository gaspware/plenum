// Runs inside the sandbox: node fsop.mjs <read|write> <root> <path> <bytes>
// read: <bytes> is the size limit. write: <bytes> is the number to take from stdin.
import { lstat, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const [op, root, relative, bytes] = process.argv.slice(2);

function fail(message) {
  process.stderr.write(message);
  process.exit(2);
}

/** Resolves symlinks in the existing part of the path and refuses anything outside root. */
async function confine(target) {
  const base = await realpath(root);
  let existing = target;
  const missing = [];
  // lstat, so a dangling symlink counts as existing and fails in realpath below.
  while (!(await lstat(existing).catch(() => null))) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const real = await realpath(existing).catch(() => fail("Path leaves the workspace"));
  const resolved = path.join(real, ...missing);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) fail("Path leaves the workspace");
  return resolved;
}

function readStdin(length) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    if (length === 0) return resolve(Buffer.alloc(0));
    process.stdin.on("data", (chunk) => {
      chunks.push(chunk);
      received += chunk.length;
      if (received >= length) {
        process.stdin.destroy();
        resolve(Buffer.concat(chunks).subarray(0, length));
      }
    });
    process.stdin.on("end", () => reject(new Error("Input ended early")));
  });
}

try {
  const target = await confine(path.resolve(root, relative));
  if (op === "read") {
    const info = await stat(target);
    if (!info.isFile()) fail("Not a file");
    if (info.size > Number(bytes)) fail("File is too large");
    process.stdout.write(await readFile(target));
  } else if (op === "write") {
    const content = await readStdin(Number(bytes));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  } else {
    fail("Unknown operation");
  }
} catch (error) {
  fail(error.code === "ENOENT" ? "File not found" : error.message);
}
