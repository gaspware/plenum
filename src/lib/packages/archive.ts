/** What a built package says about itself, read in the app so that no token goes near a sandbox. */
import { gunzipSync, inflateRawSync } from "node:zlib";
import { msg } from "@/lib/i18n";

export class PackageError extends Error {}

const MAX_UNPACKED = 500 * 1024 * 1024;

function fromTar(data: Buffer, wanted: RegExp) {
  let tar: Buffer;
  try {
    tar = gunzipSync(data, { maxOutputLength: MAX_UNPACKED });
  } catch {
    throw new PackageError(msg("The file is not a readable .tar.gz."));
  }
  const text = (at: number, length: number) => tar.toString("utf8", at, at + length).split("\0")[0];
  for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
    const size = parseInt(text(at + 124, 12).trim(), 8) || 0;
    const prefix = text(at + 345, 155);
    const name = (prefix ? `${prefix}/` : "") + text(at, 100);
    if (wanted.test(name)) return tar.toString("utf8", at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return null;
}

function fromZip(zip: Buffer, wanted: RegExp) {
  // The end record is the last thing, but for a comment of up to 64 KB.
  const end = zip.lastIndexOf(Buffer.from("504b0506", "hex"));
  if (end < 0 || end + 20 > zip.length) throw new PackageError(msg("The file is not a readable wheel."));
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const [method, size, nameLength] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28)];
    if (wanted.test(zip.toString("utf8", at + 46, at + 46 + nameLength))) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + size);
      return (method ? inflateRawSync(body, { maxOutputLength: MAX_UNPACKED }) : body).toString("utf8");
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return null;
}

export type NpmManifest = { name: string; version: string; private?: boolean; publishConfig?: { access?: string } } & Record<string, unknown>;

export function npmManifest(data: Buffer): NpmManifest {
  const text = fromTar(data, /^[^/]+\/package\.json$/);
  let manifest: NpmManifest | null = null;
  try {
    manifest = text ? JSON.parse(text) : null;
  } catch {
    // Said below.
  }
  if (typeof manifest?.name !== "string" || typeof manifest.version !== "string") {
    throw new PackageError(msg("This is not an npm package: build it with `npm pack`."));
  }
  if (manifest.private) throw new PackageError(msg("The package is marked private."));
  return manifest;
}

const REPEATED: Record<string, string> = {
  classifier: "classifiers", "requires-dist": "requires_dist", "project-url": "project_urls",
  "provides-extra": "provides_extra", "license-file": "license_file", dynamic: "dynamic", platform: "platform",
};

/** The upload form's fields, from the package's METADATA or PKG-INFO. */
export function pythonMetadata(file: string, data: Buffer) {
  const wheel = file.endsWith(".whl");
  const text = wheel ? fromZip(data, /^[^/]+\.dist-info\/METADATA$/) : fromTar(data, /^[^/]+\/PKG-INFO$/);
  if (!text) throw new PackageError(msg("This is not a Python wheel or source distribution."));
  const [head, ...body] = text.replaceAll("\r\n", "\n").split("\n\n");
  const fields: [string, string][] = [];
  // Indented lines continue the one above.
  for (const line of head.replace(/\n[ \t]+/g, "\n ").split(/\n(?! )/)) {
    const found = /^([A-Za-z-]+):\s*([\s\S]*)$/.exec(line);
    if (!found) continue;
    const key = found[1].toLowerCase();
    fields.push([REPEATED[key] ?? key.replaceAll("-", "_"), found[2]]);
  }
  const description = body.join("\n\n");
  if (description.trim()) fields.push(["description", description]);
  const value = (key: string) => fields.find(([k]) => k === key)?.[1];
  const [name, version] = [value("name"), value("version")];
  if (!name || !version) throw new PackageError(msg("The package has no name or version."));
  fields.push(["filetype", wheel ? "bdist_wheel" : "sdist"], ["pyversion", wheel ? file.split("-").at(-3) ?? "py3" : "source"]);
  return { name, version, fields };
}
