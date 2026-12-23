import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { forgeConfig } from "./config";
import { patches } from "./gitea";
import { parseGitLab, validDelivery } from "./webhook";

describe("forgeConfig", () => {
  it("needs an id and a secret, and defaults only GitLab's address", () => {
    const env = { GITLAB_CLIENT_ID: "a", GITLAB_CLIENT_SECRET: "b", GITEA_CLIENT_ID: "a", GITEA_CLIENT_SECRET: "b" };
    expect(forgeConfig("gitlab", env)?.url).toBe("https://gitlab.com");
    expect(forgeConfig("gitea", env)).toBeNull();
    expect(forgeConfig("gitlab", {})).toBeNull();
  });
});

describe("validDelivery", () => {
  it("checks GitLab's token and Gitea's signature", () => {
    expect(validDelivery("gitlab", "s", "{}", new Headers({ "x-gitlab-token": "s" }))).toBe(true);
    expect(validDelivery("gitlab", "s", "{}", new Headers({ "x-gitlab-token": "t" }))).toBe(false);
    const signature = createHmac("sha256", "s").update("{}").digest("hex");
    expect(validDelivery("gitea", "s", "{}", new Headers({ "x-gitea-signature": signature }))).toBe(true);
    expect(validDelivery("gitea", "s", "{ }", new Headers({ "x-gitea-signature": signature }))).toBe(false);
  });
});

describe("parseGitLab", () => {
  const project = { id: 7, path_with_namespace: "a/b/c" };

  it("reads a failed pipeline", () => {
    const { ci } = parseGitLab({
      object_kind: "pipeline", project, object_attributes: { sha: "abc", ref: "dev", status: "failed" },
      builds: [{ name: "test", status: "failed" }],
    });
    expect(ci).toMatchObject({ forge: "gitlab", repository: "a/b/c", check: "test", conclusion: "failure" });
  });

  it("reads a comment on a merge request, but not GitLab's own notes", () => {
    const payload = {
      object_kind: "note", project, user: { id: 1, username: "ada" }, merge_request: { iid: 3 },
      object_attributes: { note: "@plenum go", noteable_type: "MergeRequest", system: false },
    };
    expect(parseGitLab(payload).mention).toMatchObject({ number: 3, isPull: true });
    expect(parseGitLab({ ...payload, object_attributes: { ...payload.object_attributes, system: true } })).toEqual({});
  });
});

describe("patches", () => {
  it("cuts a diff into one patch per file", () => {
    const diff = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/y b/y\nnew file mode 100644\n";
    expect(patches(diff)).toEqual(new Map([["x", "@@ -1 +1 @@\n-a\n+b\n"], ["y", ""]]));
  });
});
