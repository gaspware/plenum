/** What may be imported from a local folder. Also used in the browser; public/plenum.mjs has a copy. */

import { isWorkbookPath } from "../files/vba";

export const MAX_IMPORT_FILE = 2 * 1024 * 1024;
export const MAX_IMPORT_FILES = 2000;
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
/** One request. Base64 adds a third, and the server refuses bodies over 8 MB. */
export const MAX_BATCH_FILES = 100;
export const MAX_BATCH_BYTES = 4 * 1024 * 1024;

/** Dependencies, caches and version control: never worth uploading. */
const SKIPPED = new Set([".git", "node_modules", ".next", ".venv", "venv", "__pycache__", ".gradle", "Pods", ".DS_Store"]);

/** Workbooks can hold sensitive data, so they are never taken in. */
export const isSkipped = (path: string) => path.split("/").some((part) => SKIPPED.has(part)) || isWorkbookPath(path);

const SECRET_NAME = new RegExp(
  "^(\\.env(\\..*)?|.*\\.env|.*\\.(pem|key|p12|pfx|jks|keystore|ppk)|id_(rsa|dsa|ecdsa|ed25519)|" +
    "\\.(npmrc|pypirc|netrc|htpasswd|git-credentials)|auth\\.json|wp-config\\.php|credentials(\\.json)?|" +
    "service[-_]?account.*\\.json|secrets?\\.(json|ya?ml|toml|php|env))$",
);
const EXAMPLE = /\.(example|sample|template|dist)$/;

/** A guess from the name and the start of the file. */
export function isSecret(path: string, content = "") {
  const parts = path.toLowerCase().split("/");
  const name = parts.at(-1)!;
  if (EXAMPLE.test(name)) return false;
  return SECRET_NAME.test(name) || parts.includes(".ssh") || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(content);
}

/** A plain relative path inside the folder, outside `.git`. */
export function isImportPath(path: string) {
  if (!path || path.length > 500 || /[\x00-\x1f\x7f\\]/.test(path)) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}
