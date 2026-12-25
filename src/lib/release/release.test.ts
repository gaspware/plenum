import { describe, expect, it } from "vitest";

import type { FileChange, ReleaseForge } from "./forges";
import { planRelease, publishRelease } from "./index";
import { addToChangelog, commitNotes, latestTag, unreleasedNotes } from "./rules";

function forge(files: Record<string, string>) {
  const made = { commits: [] as FileChange[][], releases: [] as string[] };
  const fake: ReleaseForge = {
    defaultBranch: async () => "main",
    head: async () => "abc",
    tags: async () => ["v1.9.0", "v1.10.0", "nightly"],
    commits: async () => ["feat: maps", "Merge next", "Merge pull request #4 from a/b\n\nFix saving"],
    read: async (path) => files[path] ?? null,
    commit: async (_, __, ___, changes) => (made.commits.push(changes), "def"),
    release: async ({ tag, sha }) => (made.releases.push(`${tag}@${sha}`), { url: "url", attach: async () => {} }),
  };
  return { fake, made };
}

describe("releases", () => {
  it("orders versions and writes notes", () => {
    expect(latestTag(["1.0.0", "1.0.0-rc.1", "0.9.0"])).toBe("1.0.0");
    expect(commitNotes(["Merge branch 'x'", "Add a", "Add a"])).toBe("- Add a");
  });

  it("keeps the changelog's other sections", () => {
    const before = "# Changelog\n\n## Unreleased\n\n- New\n\n## 1.0.0 - 2026-01-01\n\n- Old\n";
    expect(unreleasedNotes(before)).toBe("- New");
    const after = addToChangelog(before, "1.1.0", "2026-02-01", "- New");
    expect(after).toBe("# Changelog\n\n## 1.1.0 - 2026-02-01\n\n- New\n\n## 1.0.0 - 2026-01-01\n\n- Old\n");
    // A second try after a failed release changes nothing.
    expect(addToChangelog(after, "1.1.0", "2026-02-01", "- New")).toBe(after);
  });

  it("plans and publishes", async () => {
    const { fake, made } = forge({ "package.json": '{\n  "version": "1.10.0"\n}\n' });
    const plan = await planRelease(fake);
    expect(plan).toMatchObject({ last: "v1.10.0", suggested: "minor", prefix: "v", notes: "- feat: maps\n- Fix saving (#4)" });
    const input = { branch: "main", head: "abc", version: "1.11.0", tag: "v1.11.0", notes: "- x", prerelease: false, updateFiles: true };
    await publishRelease(fake, input);
    expect(made.commits[0].map((f) => f.path)).toEqual(["CHANGELOG.md", "package.json"]);
    expect(made.commits[0][1].content).toBe('{\n  "version": "1.11.0"\n}\n');
    expect(made.releases).toEqual(["v1.11.0@def"]);
    await expect(publishRelease(fake, { ...input, head: "old" })).rejects.toThrow("new commits");
    await expect(publishRelease(fake, { ...input, version: "1.10.0", tag: "v1.10.0" })).rejects.toThrow("already exists");
  });
});
