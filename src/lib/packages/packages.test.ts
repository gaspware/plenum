import { gzipSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import { npmManifest, pythonMetadata } from "./archive";
import { publishPackage } from "./registries";

function tgz(name: string, content: string) {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(Buffer.byteLength(content).toString(8).padStart(11, "0"), 124);
  const body = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512);
  body.write(content);
  return gzipSync(Buffer.concat([header, body, Buffer.alloc(1024)]));
}

const npm = tgz("package/package.json", JSON.stringify({ name: "@me/tool", version: "1.0.0-rc.1" }));

describe("packages", () => {
  it("reads npm and Python packages", () => {
    expect(npmManifest(npm).name).toBe("@me/tool");
    const info = "Metadata-Version: 2.1\nName: tool\nVersion: 1.2.0\nClassifier: A\nClassifier: B\n\nRead me";
    const found = pythonMetadata("tool-1.2.0.tar.gz", tgz("tool-1.2.0/PKG-INFO", info));
    expect(found).toMatchObject({ name: "tool", version: "1.2.0" });
    expect(found.fields).toContainEqual(["classifiers", "B"]);
    expect(found.fields).toContainEqual(["description", "Read me"]);
  });

  it("publishes a pre-release without moving latest, and keeps the token out of errors", async () => {
    const send = vi.fn<typeof fetch>(async () => new Response("bad secret-token", { status: 403 }));
    await expect(publishPackage("npm", "t.tgz", npm, "secret-token", send)).rejects.toThrow("bad [token]");
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("https://registry.npmjs.org/@me%2ftool");
    expect(JSON.parse(init!.body as string)["dist-tags"]).toEqual({ next: "1.0.0-rc.1" });
  });
});
