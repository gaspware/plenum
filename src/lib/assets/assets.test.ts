import { describe, expect, it } from "vitest";

import { resolveReference } from "./references";
import { assetKind } from "./shared";

describe("assets", () => {
  it("knows them by extension", () => {
    expect([assetKind("a/Hero.PNG"), assetKind("jump.ogg"), assetKind("ship.glb"), assetKind("main.ts")])
      .toEqual(["image", "sound", "model", null]);
  });

  it("lets a model load only files of the repository", () => {
    const paths = ["art/ship.gltf", "art/ship.bin", "tex/hull.png"];
    const load = (requested: string) => resolveReference("art/ship.gltf", requested, paths, (p) => `/file/${p}`);
    expect(load("ship.bin")).toBe("/file/art/ship.bin");
    expect(load("/api/projects/1/ship.bin")).toBe("/file/art/ship.bin");
    expect(load("../tex/hull.png")).toBe("/file/tex/hull.png");
    expect(load("data:image/png;base64,AA")).toBe("data:image/png;base64,AA");
    for (const bad of ["https://evil.example/x.png", "//evil.example/x", "/api/other", "../../x", "%2e%2e/%2e%2e/x"]) {
      expect(load(bad)).toBe("data:,");
    }
  });
});
