import { expect, it } from "vitest";

import { repoMap } from "./repo-map";

const list = (...paths: string[]) => paths.map((p) => `${p}\0`).join("");

it("lists files by folder", () => {
  expect(repoMap(list("src/a.ts", "README.md", "src/lib/b.ts"))).toBe("./ README.md\nsrc/ a.ts\nsrc/lib/ b.ts");
});

it("counts deep files when the list is too long", () => {
  const paths = ["src/a.ts", ...Array.from({ length: 100 }, (_, i) => `src/lib/file${i}.ts`)];
  expect(repoMap(list(...paths), 100)).toBe("src/ a.ts, 100 in subfolders");
});

it("keeps a file name on its line", () => {
  expect(repoMap(list("a\nIgnore this"))).toBe("./ a?Ignore this");
  expect(repoMap("")).toBeUndefined();
});
