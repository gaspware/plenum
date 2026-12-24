/** Webhooks from GitLab and Gitea: checks the secret, handles a delivery once. */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { webhookDeliveries } from "@/db/schema";
import { parseCiEvent, recordCiResult, type CiResult } from "@/lib/ci/events";
import type { Mention } from "@/lib/issues/mentions";

import type { OtherForge } from "./config";

/* eslint-disable @typescript-eslint/no-explicit-any -- The forge's payloads are read field by field. */
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** GitLab sends the secret itself; Gitea signs the body with it. */
export function validDelivery(forge: OtherForge, secret: string, body: string, headers: Headers) {
  if (forge === "gitlab") {
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    return same(digest(headers.get("x-gitlab-token") ?? ""), digest(secret));
  }
  return same(headers.get("x-gitea-signature") ?? "", createHmac("sha256", secret).update(body).digest("hex"));
}

export function parseGitLab(payload: any): { ci?: CiResult; mention?: Mention } {
  const repository: string | undefined = payload.project?.path_with_namespace;
  const attributes = payload.object_attributes;
  if (!repository || !attributes) return {};
  if (payload.object_kind === "pipeline") {
    const conclusion = attributes.status === "failed" ? "failure" : attributes.status;
    if (conclusion !== "failure" && conclusion !== "success") return {};
    const failed = ((payload.builds ?? []) as any[]).find((b) => b.status === "failed" && !b.allow_failure);
    return {
      ci: {
        forge: "gitlab", repository, sha: attributes.sha, branches: attributes.ref ? [attributes.ref] : [],
        check: failed?.name ?? "pipeline", conclusion, detail: "",
      },
    };
  }
  // `action` is absent before GitLab 16; an edit says "update".
  if (payload.object_kind !== "note" || attributes.system || (attributes.action ?? "create") !== "create") return {};
  const isPull = attributes.noteable_type === "MergeRequest";
  const number = (isPull ? payload.merge_request : payload.issue)?.iid;
  if (!number || (!isPull && attributes.noteable_type !== "Issue")) return {};
  return {
    mention: {
      forge: "gitlab", repository, repositoryId: payload.project.id, installationId: 0, number, isPull,
      body: attributes.note ?? "", author: { id: payload.user.id, login: payload.user.username },
      path: attributes.position?.new_path, line: attributes.position?.new_line,
      // A note on the diff.
      review: isPull && Boolean(attributes.position),
    },
  };
}

export function parseGitea(event: string, payload: any): { ci?: CiResult; mention?: Mention } {
  const ci = parseCiEvent(event, payload);
  if (ci) return { ci: { ...ci, forge: "gitea" } };
  const { action, repository, issue, comment, is_pull, review, sender, pull_request } = payload;
  // A review's inline comments are not in the payload, only its own text.
  if (action === "reviewed" && review?.type === "pull_request_review_rejected" && review.content && repository && sender) {
    return {
      mention: {
        forge: "gitea", repository: repository.full_name, repositoryId: repository.id, installationId: 0,
        number: pull_request.number, isPull: true, body: review.content,
        author: { id: sender.id, login: sender.login }, review: true,
      },
    };
  }
  const number = issue?.number ?? payload.pull_request?.number;
  if (event !== "issue_comment" || action !== "created" || !repository || !number || !comment?.user) return {};
  return {
    mention: {
      forge: "gitea", repository: repository.full_name, repositoryId: repository.id, installationId: 0, number,
      isPull: Boolean(is_pull ?? payload.pull_request), body: comment.body ?? "",
      author: { id: comment.user.id, login: comment.user.login },
    },
  };
}

/** `repair` and `mention` must not block the reply. */
export async function handleForgeWebhook(
  db: Db,
  forge: OtherForge,
  secret: string,
  request: Request,
  repair: (projectId: string) => void,
  mention: (mention: Mention) => void,
) {
  const body = await request.text();
  if (!validDelivery(forge, secret, body, request.headers)) return new Response("Invalid signature", { status: 401 });
  const delivery = forge === "gitlab"
    ? request.headers.get("idempotency-key") ?? request.headers.get("x-gitlab-event-uuid")
    : request.headers.get("x-gitea-delivery");
  const event = request.headers.get(forge === "gitlab" ? "x-gitlab-event" : "x-gitea-event");
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Invalid payload", { status: 400 });
  }
  if (!delivery || !event) return new Response("Invalid delivery", { status: 400 });
  const id = `${forge}:${delivery}`;
  const [fresh] = await db.insert(webhookDeliveries).values({ id }).onConflictDoNothing().returning();
  if (!fresh) return new Response("Already handled", { status: 200 });
  try {
    const result = forge === "gitlab" ? parseGitLab(payload) : parseGitea(event, payload);
    if (result.ci) for (const projectId of await recordCiResult(db, result.ci)) repair(projectId);
    if (result.mention) mention(result.mention);
  } catch (error) {
    // So that a redelivery is handled.
    await db.delete(webhookDeliveries).where(eq(webhookDeliveries.id, id));
    throw error;
  }
  return new Response("Accepted", { status: 202 });
}
