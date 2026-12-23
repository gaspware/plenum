import type { BranchClient, CiClient, IssueClient, PublishClient, RepositoryCreator } from "@/lib/github-app";
import type * as hubs from "@/lib/github-hub";
import type { Hub } from "@/lib/github-hub";

export type ForgeApp = PublishClient & CiClient & IssueClient & BranchClient & RepositoryCreator & {
  /** Asks the forge to report CI results and comments to `url`. Does nothing when it already does. */
  createHook(repository: string, url: string, secret: string): Promise<void>;
};

type Github = typeof hubs;

/**
 * What the repository tab needs. GitLab numbers issues and merge requests apart,
 * so calls on a number also say which of the two is meant.
 */
export type HubApi = Pick<Github,
  "listPulls" | "listChecks" | "checkLog" | "rerunFailed" | "canRerun" | "changesRequested" | "getPull" |
  "mergePull" | "reviewPull" | "setDraft" | "listIssues" | "getIssue" | "createIssue" | "listBranches" |
  "deleteMergedBranch"
> & {
  addComment(hub: Hub, number: number, body: string, isPull?: boolean): Promise<void>;
  editItem(hub: Hub, number: number, changes: Parameters<Github["editItem"]>[2], isPull?: boolean): Promise<void>;
};
