/** Safe to import in the browser. */
export const REGISTRIES = { npm: "npm", pypi: "PyPI" } as const;
export type Registry = keyof typeof REGISTRIES;
export const isRegistry = (value: unknown): value is Registry => value === "npm" || value === "pypi";

/** Which registry a built file is for, by its name; null when it is not a package. */
export function registryFor(path: string): Registry | null {
  if (path.endsWith(".tgz")) return "npm";
  return path.endsWith(".whl") || path.endsWith(".tar.gz") ? "pypi" : null;
}

export const BUILD_REQUEST =
  "Build this project's release files into dist/. For a command-line tool, build for Linux, macOS and Windows " +
  "on x64 and arm64 where the toolchain can cross-compile, one file per system with the system in its name, and " +
  "say which systems you could not build. For an npm package run `npm pack --pack-destination dist`; for a " +
  "Python package build a wheel and an sdist. Do not publish anything.";
