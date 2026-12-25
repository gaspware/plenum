/** Uploading a package to npm or PyPI. */
import { createHash } from "node:crypto";

import { npmManifest, PackageError, pythonMetadata } from "./archive";
import type { Registry } from "./rules";

const hash = (algorithm: string, data: Buffer, encoding: "hex" | "base64" = "hex") =>
  createHash(algorithm).update(data).digest(encoding);

export function describePackage(registry: Registry, file: string, data: Buffer) {
  const { name, version } = registry === "npm" ? npmManifest(data) : pythonMetadata(file, data);
  return { name, version, size: data.length, sha256: hash("sha256", data) };
}

export function npmDocument(data: Buffer) {
  const manifest = npmManifest(data);
  const { name, version } = manifest;
  const file = `${name}-${version}.tgz`;
  return {
    _id: name,
    name,
    description: manifest.description,
    // A pre-release must not become what `npm install` picks.
    "dist-tags": { [version.includes("-") ? "next" : "latest"]: version },
    versions: {
      [version]: {
        ...manifest,
        _id: `${name}@${version}`,
        dist: {
          shasum: hash("sha1", data),
          integrity: `sha512-${hash("sha512", data, "base64")}`,
          tarball: `https://registry.npmjs.org/${name}/-/${file}`,
        },
      },
    },
    access: manifest.publishConfig?.access ?? null,
    _attachments: { [file]: { content_type: "application/octet-stream", data: data.toString("base64"), length: data.length } },
  };
}

/** Returns the published version's page. */
export async function publishPackage(registry: Registry, file: string, data: Buffer, token: string, send = fetch) {
  const { name, version } = describePackage(registry, file, data);
  let request: [string, RequestInit];
  if (registry === "npm") {
    request = [`https://registry.npmjs.org/${name.replace("/", "%2f")}`, {
      method: "PUT", body: JSON.stringify(npmDocument(data)),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": "Plenum" },
    }];
  } else {
    const form = new FormData();
    const fields = [
      [":action", "file_upload"], ["protocol_version", "1"], ["sha256_digest", hash("sha256", data)],
      ...pythonMetadata(file, data).fields,
    ];
    for (const [key, value] of fields) form.append(key, value);
    form.append("content", new Blob([new Uint8Array(data)]), file);
    request = ["https://upload.pypi.org/legacy/", {
      method: "POST", body: form,
      headers: { authorization: `Basic ${Buffer.from(`__token__:${token}`).toString("base64")}`, "user-agent": "Plenum" },
    }];
  }
  const response = await send(request[0], { ...request[1], signal: AbortSignal.timeout(120_000), redirect: "error" });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).replaceAll(token, "[token]").slice(0, 500);
    throw new PackageError(`${registry === "npm" ? "npm" : "PyPI"} refused (${response.status}): ${detail || response.statusText}`);
  }
  return registry === "npm"
    ? `https://www.npmjs.com/package/${name}/v/${version}`
    : `https://pypi.org/project/${name}/${version}/`;
}
