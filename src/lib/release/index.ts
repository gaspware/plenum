/** Working out the next release, and making it. */
import { GitHubRequestError } from "@/lib/github-app";

import type { FileChange, ReleaseForge } from "./forges";
import {
  addToChangelog, bump, commitNotes, isVersion, latestTag, setVersion, suggestedBump, unreleasedNotes, VERSION_FILES,
} from "./rules";
import { msg } from "@/lib/i18n";

const CHANGELOG = "CHANGELOG.md";

export async function planRelease(forge: ReleaseForge, wanted?: string) {
  const branch = wanted || (await forge.defaultBranch());
  const [head, tags] = await Promise.all([forge.head(branch), forge.tags()]);
  const last = latestTag(tags);
  const [messages, changelog] = await Promise.all([forge.commits(last, head), forge.read(CHANGELOG, head)]);
  return {
    branch, head, last,
    versions: { patch: bump(last, "patch"), minor: bump(last, "minor"), major: bump(last, "major") },
    suggested: suggestedBump(messages),
    // Tags keep the style they already have.
    prefix: !last || last.startsWith("v") ? "v" : "",
    notes: (changelog && unreleasedNotes(changelog)) || commitNotes(messages),
    commits: messages.length,
  };
}

export type ReleasePlan = Awaited<ReturnType<typeof planRelease>>;

export type Publish = {
  branch: string; head: string; version: string; tag: string; notes: string; prerelease: boolean;
  /** Whether to commit the changelog and version number first. */
  updateFiles: boolean;
  /** Built files to attach, already read. */
  assets?: { name: string; data: Buffer }[];
};

export async function publishRelease(forge: ReleaseForge, input: Publish, date = new Date().toISOString().slice(0, 10)) {
  const { branch, head, version, tag, notes, prerelease, updateFiles } = input;
  if (!isVersion(version)) throw new GitHubRequestError(msg("Write the version as 1.2.3."));
  if (tag !== version && tag !== `v${version}`) throw new GitHubRequestError(msg("The tag does not match the version."));
  if ((await forge.tags()).includes(tag)) throw new GitHubRequestError(msg(`The tag ${tag} already exists.`));
  if ((await forge.head(branch)) !== head) throw new GitHubRequestError(msg("The branch has new commits. Check the release again."));

  let sha = head;
  if (updateFiles) {
    const files: FileChange[] = [];
    const changelog = await forge.read(CHANGELOG, head);
    const next = addToChangelog(changelog ?? "", version, date, notes);
    if (next !== changelog) files.push({ path: CHANGELOG, content: next, isNew: changelog === null });
    for (const path of VERSION_FILES) {
      const content = await forge.read(path, head);
      const changed = content === null ? null : setVersion(path, content, version);
      if (changed !== null && changed !== content) files.push({ path, content: changed, isNew: false });
    }
    if (files.length) sha = await forge.commit(branch, head, `Release ${version}`, files);
  }
  const made = await forge.release({ tag, sha, notes, prerelease });
  // The release exists by now, so a file that fails is reported and not thrown.
  const failed: string[] = [];
  for (const asset of input.assets ?? []) {
    await made.attach(asset.name, asset.data).catch((error) => {
      console.error("Release upload:", error instanceof Error ? error.message : error);
      failed.push(asset.name);
    });
  }
  return { url: made.url, sha, failed };
}
