/** The few calls a release needs, on each forge. */
import { requireForge } from "@/lib/forges/config";
import { forgeRequest, optional, type Request } from "@/lib/forges/http";
import { api, encodeRef, GitHubRequestError } from "@/lib/github-app";
import type { Hub } from "@/lib/github-hub";
import { msg } from "@/lib/i18n";

export type FileChange = { path: string; content: string; isNew: boolean };
export type NewRelease = { tag: string; sha: string; notes: string; prerelease: boolean };

export type Made = {
  url: string;
  /** Adds a file for download. */
  attach(name: string, data: Buffer): Promise<void>;
};

export type ReleaseForge = {
  defaultBranch(): Promise<string>;
  head(branch: string): Promise<string>;
  tags(): Promise<string[]>;
  /** Messages of the commits in `head` since `base`, oldest first; without a base, the latest ones. */
  commits(base: string | null, head: string): Promise<string[]>;
  read(path: string, ref: string): Promise<string | null>;
  /** One commit on `branch`, which must still be at `parent`. Returns the new commit. */
  commit(branch: string, parent: string, message: string, files: FileChange[]): Promise<string>;
  /** Makes the tag and the release. */
  release(release: NewRelease): Promise<Made>;
};

/* eslint-disable @typescript-eslint/no-explicit-any -- The forges' answers are read field by field. */
const missing = async <T>(request: Promise<T>): Promise<T | null> => {
  try {
    return await request;
  } catch (error) {
    if (error instanceof GitHubRequestError && /: 404 /.test(error.message)) return null;
    throw error;
  }
};
async function upload(url: string, token: string, method: string, body: Buffer | FormData) {
  const response = await fetch(url, {
    method,
    body: body instanceof FormData ? body : new Uint8Array(body),
    signal: AbortSignal.timeout(120_000),
    headers: {
      Authorization: `Bearer ${token}`, "User-Agent": "Plenum",
      ...(!(body instanceof FormData) && { "Content-Type": "application/octet-stream" }),
    },
  });
  if (!response.ok) throw new GitHubRequestError(msg(`Upload failed: ${response.status}`));
}
const moved = () => new GitHubRequestError(msg("The branch has new commits. Check the release again."));
const filePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

function github({ token, repository }: Hub): ReleaseForge {
  const call = (path: string, method?: string, body?: object): Promise<any> =>
    api(`/repos/${repository}${path}`, token, { method, body });
  return {
    defaultBranch: async () => (await call("")).default_branch,
    head: async (branch) => (await call(`/git/ref/heads/${encodeRef(branch)}`)).object.sha,
    tags: async () => ((await call("/tags?per_page=100")) as any[]).map((t) => t.name),
    async commits(base, head) {
      const list: any[] = base
        ? (await call(`/compare/${encodeRef(base)}...${head}`)).commits
        : (await call(`/commits?sha=${head}&per_page=50`)).reverse();
      return list.map((c) => c.commit.message);
    },
    async read(path, ref) {
      const file = await missing(call(`/contents/${filePath(path)}?ref=${ref}`));
      if (!file) return null;
      // Large files come without their content.
      const blob = file.content ? file : await call(`/git/blobs/${file.sha}`);
      return Buffer.from(blob.content, "base64").toString("utf8");
    },
    async commit(branch, parent, message, files) {
      const base = (await call(`/git/commits/${parent}`)).tree.sha;
      const tree = await call("/git/trees", "POST", {
        base_tree: base, tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
      });
      const commit = await call("/git/commits", "POST", { message, tree: tree.sha, parents: [parent] });
      // Not forced, so it fails if the branch has moved.
      await call(`/git/refs/heads/${encodeRef(branch)}`, "PATCH", { sha: commit.sha, force: false });
      return commit.sha;
    },
    async release({ tag, sha, notes, prerelease }) {
      const made = await call("/releases", "POST", { tag_name: tag, target_commitish: sha, name: tag, body: notes, prerelease });
      // GitHub takes the files at another host, which it names.
      const to = String(made.upload_url ?? "").split("{")[0];
      return {
        url: made.html_url,
        attach: (name, data) => upload(`${to}?name=${encodeURIComponent(name)}`, token, "POST", data),
      };
    },
  };
}

function gitea({ token, repository }: Hub): ReleaseForge {
  const call = (path: string, init?: Request): Promise<any> => forgeRequest("gitea", `/repos/${repository}${path}`, token, init);
  const head = async (branch: string) => (await call(`/branches/${encodeRef(branch)}`)).commit.id as string;
  return {
    defaultBranch: async () => (await call("")).default_branch,
    head,
    tags: async () => ((await call("/tags?limit=50")) as any[]).map((t) => t.name),
    async commits(base, sha) {
      const list: any[] = base
        ? (await call(`/compare/${encodeRef(base)}...${sha}`)).commits
        : await call(`/commits?sha=${sha}&limit=50`);
      // Gitea lists the newest first.
      return list.map((c) => c.commit.message).reverse();
    },
    async read(path, ref) {
      const file = await optional(call(`/contents/${filePath(path)}?ref=${ref}`));
      return file ? Buffer.from(file.content ?? "", "base64").toString("utf8") : null;
    },
    async commit(branch, parent, message, files) {
      if ((await head(branch)) !== parent) throw moved();
      const changes = await Promise.all(files.map(async (f) => ({
        operation: f.isNew ? "create" : "update", path: f.path, content: Buffer.from(f.content).toString("base64"),
        ...(!f.isNew && { sha: (await call(`/contents/${filePath(f.path)}?ref=${parent}`)).sha }),
      })));
      return (await call("/contents", { method: "POST", body: { branch, message, files: changes } })).commit.sha;
    },
    async release({ tag, sha, notes, prerelease }) {
      const body = { tag_name: tag, target_commitish: sha, name: tag, body: notes, prerelease };
      const made = await call("/releases", { method: "POST", body });
      return {
        url: made.html_url,
        attach(name, data) {
          const form = new FormData();
          form.append("attachment", new Blob([new Uint8Array(data)]), name);
          const to = `${requireForge("gitea").url}/api/v1/repos/${repository}/releases/${made.id}/assets`;
          return upload(`${to}?name=${encodeURIComponent(name)}`, token, "POST", form);
        },
      };
    },
  };
}

function gitlab({ token, repository }: Hub): ReleaseForge {
  const project = `/projects/${encodeURIComponent(repository)}`;
  const call = (path: string, init?: Request): Promise<any> => forgeRequest("gitlab", `${project}${path}`, token, init);
  const head = async (branch: string) => (await call(`/repository/branches/${encodeURIComponent(branch)}`)).commit.id as string;
  return {
    defaultBranch: async () => (await call("")).default_branch,
    head,
    tags: async () => ((await call("/repository/tags?per_page=100")) as any[]).map((t) => t.name),
    async commits(base, sha) {
      const list: any[] = base
        ? (await call(`/repository/compare?from=${encodeURIComponent(base)}&to=${sha}`)).commits
        : (await call(`/repository/commits?ref_name=${sha}&per_page=50`)).reverse();
      return list.map((c) => c.message);
    },
    read: (path, ref) => optional(call(`/repository/files/${encodeURIComponent(path)}/raw?ref=${ref}`, { text: true })),
    async commit(branch, parent, message, files) {
      if ((await head(branch)) !== parent) throw moved();
      const actions = files.map((f) => ({ action: f.isNew ? "create" : "update", file_path: f.path, content: f.content }));
      return (await call("/repository/commits", { method: "POST", body: { branch, commit_message: message, actions } })).id;
    },
    async release({ tag, sha, notes }) {
      // GitLab has no pre-releases.
      const made = await call("/releases", { method: "POST", body: { tag_name: tag, ref: sha, name: tag, description: notes } });
      return {
        url: made._links.self,
        // GitLab keeps files in the package registry and links them from the release.
        async attach(name, data) {
          const path = `/packages/generic/release/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
          const to = `${requireForge("gitlab").url}/api/v4${project}${path}`;
          await upload(to, token, "PUT", data);
          await call(`/releases/${encodeURIComponent(tag)}/assets/links`, { method: "POST", body: { name, url: to } });
        },
      };
    },
  };
}

export const releaseForge = (forge: string, hub: Hub) => (forge === "gitlab" ? gitlab : forge === "gitea" ? gitea : github)(hub);
