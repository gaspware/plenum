import path from "node:path";

export const WORKSPACE = "/workspace";

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathError";
  }
}

/**
 * Turns an untrusted path into one relative to the workspace root, or throws.
 * Symlinks are checked inside the sandbox (sandbox/fsop.mjs).
 */
export function workspacePath(input: string): string {
  if (input.includes("\0")) throw new PathError("Path contains a null byte");
  if (path.posix.isAbsolute(input)) throw new PathError("Path must be relative to the workspace");
  const normalized = path.posix.normalize(input || ".");
  if (normalized === ".." || normalized.startsWith("../")) throw new PathError("Path leaves the workspace");
  return normalized;
}
