/**
 * Create, rename and delete in the workspace: `node -e TREE_OPS <op> <root> <path> [to]`.
 * Sent inline, so sandboxes built from an older image have it too.
 */
export const TREE_OPS = `const { lstat, mkdir, realpath, rename, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const [op, root, from, to] = process.argv.slice(1);

function fail(message, code = 2) {
  process.stderr.write(message);
  process.exit(code);
}
const exists = (target) => lstat(target).then(() => true, () => false);

// Resolves symlinks in the folders leading to the entry, never the entry itself: renaming or
// deleting a link acts on the link.
async function confine(relative) {
  const base = await realpath(root);
  const target = path.resolve(base, relative);
  let existing = path.dirname(target);
  const missing = [path.basename(target)];
  while (!(await exists(existing))) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const real = await realpath(existing).catch(() => fail("Path leaves the workspace"));
  const resolved = path.join(real, ...missing);
  if (!resolved.startsWith(base + path.sep)) fail("Path leaves the workspace");
  if (path.relative(base, resolved).split(path.sep).includes(".git")) fail("The .git folder is off limits");
  return resolved;
}

async function free(target) {
  if (await exists(target)) fail("Something with that name already exists", 3);
  await mkdir(path.dirname(target), { recursive: true });
}

(async () => {
  const source = await confine(from);
  if (op === "create") {
    await free(source);
    await writeFile(source, "", { flag: "wx" });
  } else if (op === "mkdir") {
    await free(source);
    await mkdir(source);
  } else if (op === "rename") {
    const destination = await confine(to);
    if (!(await exists(source))) fail("It no longer exists");
    if (destination.startsWith(source + path.sep)) fail("A folder cannot move into itself");
    await free(destination);
    await rename(source, destination);
  } else if (op === "delete") {
    if (!(await exists(source))) fail("It no longer exists");
    await rm(source, { recursive: true });
  } else {
    fail("Unknown operation");
  }
})().catch((error) => fail(error.message));`;
