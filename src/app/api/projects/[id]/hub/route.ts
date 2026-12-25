/** Pull requests, issues, checks and branches. No checkout is involved, and agents have no way in. */
import { recordAudit } from "@/lib/audit";
import { deleteUserTokens, getUserToken, ReauthRequiredError } from "@/lib/auth/tokens";
import { findForgeAccount } from "@/lib/forges/accounts";
import { github, GitHubAuthError } from "@/lib/github";
import { GitHubRequestError } from "@/lib/github-app";
import { hubFor, withForge } from "@/lib/forges";
import { FORGE_NAMES, isOtherForge } from "@/lib/forges/config";
import type { HubApi } from "@/lib/forges/types";
import type * as github_ from "@/lib/github-hub";
import { planRelease, publishRelease } from "@/lib/release";
import { releaseForge } from "@/lib/release/forges";
import { findConversation } from "@/lib/runs/engine";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { listAlerts } from "@/lib/security/alerts";
import { scanFiles } from "@/lib/security/scan";
import { overall } from "@/lib/ui/hub";
import { checkoutOf } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";
import { readOutput } from "@/sandbox/outputs";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/hub">;
type Own = NonNullable<Awaited<ReturnType<typeof ownProject>>>;

const MAX_TEXT = 60_000;

/** The name the user goes by on the project's forge. */
async function viewer({ db, user, project }: Own) {
  if (!isOtherForge(project.forge)) return user.login;
  return (await findForgeAccount(db, user.id, project.forge))?.login ?? user.login;
}

async function handle(
  { params }: Context, action: (own: Own, hub: github_.Hub, hubs: HubApi) => Promise<Response>,
) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const { forge } = own.project;
  const other = isOtherForge(forge) ? forge : undefined;
  try {
    const client = withForge({ db: own.db, github }, forge, own.user.id).github;
    const token = await getUserToken(own.db, own.user.id, client);
    return await action(own, { token, repository: own.project.repository }, hubFor(forge));
  } catch (error) {
    if (error instanceof GitHubAuthError) {
      await deleteUserTokens(own.db, own.user.id, other);
      return new Response(new ReauthRequiredError(other).message, { status: 401 });
    }
    if (error instanceof ReauthRequiredError) return new Response(error.message, { status: 401 });
    if (error instanceof GitHubRequestError) return new Response(plain(error.message, FORGE_NAMES[other ?? "github"]), { status: 409 });
    throw error;
  }
}

/** The forge's refusal without the status code, with what to do where that is known. */
function plain(message: string, forge: string) {
  const reason = message.replace(/^\w+ request failed: \d+ /, "");
  if (/own pull request/i.test(reason)) return "GitHub does not let you review your own pull request.";
  if (/not accessible by integration/i.test(reason)) {
    return "The Plenum GitHub App does not have permission for this. Check its permissions on GitHub.";
  }
  if (/head branch was modified/i.test(reason)) return "New commits arrived. Refresh, look at them, then merge.";
  return `${forge} refused: ${reason}`;
}

const MAX_ASSETS = 200 * 1024 * 1024;

/** The chosen outputs of the task's checkout, or null when they cannot all be sent. */
async function builtFiles(id: string, request: Request, paths: string[]) {
  const own = await ownCheckout(id, request);
  if (!own) return null;
  const sandbox = new Sandboxes();
  await sandbox.ensure(own.project.workspace);
  const files: { name: string; data: Buffer }[] = [];
  let left = MAX_ASSETS;
  for (const path of paths) {
    const file = await readOutput(sandbox, own.project.workspace, path, left);
    if (!file || files.some((f) => f.name === file.name)) return null;
    left -= file.data.length;
    files.push(file);
  }
  return files;
}

export function GET(request: Request, context: Context) {
  return handle(context, async (own, hub, hubs) => {
    const query = new URL(request.url).searchParams;
    const number = Number(query.get("number"));
    const state = query.get("state") === "closed" ? "closed" : "open";
    const view = query.get("view");
    if ((view === "pull" || view === "issue" || view === "scan") && !(Number.isSafeInteger(number) && number > 0)) {
      return new Response("Invalid number", { status: 400 });
    }
    if (view === "pulls") return Response.json(await hubs.listPulls(hub, state));
    if (view === "pull") return Response.json(await hubs.getPull(hub, number, await viewer(own)));
    if (view === "scan") return Response.json(scanFiles((await hubs.getPull(hub, number, await viewer(own))).files));
    if (view === "issues") {
      return Response.json(await hubs.listIssues(hub, state, (query.get("q") ?? "").slice(0, 200)));
    }
    if (view === "issue") return Response.json(await hubs.getIssue(hub, number));
    if (view === "alerts") {
      if (isOtherForge(own.project.forge)) return new Response("Invalid view", { status: 400 });
      return Response.json(await listAlerts(hub));
    }
    if (view === "release") {
      return Response.json(await planRelease(releaseForge(own.project.forge, hub), query.get("branch")?.slice(0, 255)));
    }
    if (view === "branches") return Response.json(await hubs.listBranches(hub));
    if (view === "log") {
      const job = Number(query.get("job"));
      if (!(Number.isSafeInteger(job) && job > 0)) return new Response("Invalid job", { status: 400 });
      return Response.json({ log: await hubs.checkLog(hub, job) });
    }
    if (view !== "checks" && view !== "badge") return new Response("Invalid view", { status: 400 });

    // The branch of the task being looked at.
    const id = query.get("conversation");
    const conversation = id ? await findConversation(own.db, own.project.id, id) : null;
    if (id && !conversation) return new Response("Not found", { status: 404 });
    const { workingBranch } = await checkoutOf(own.db, own.project, conversation?.workspaceId);
    // A branch that was never pushed has nothing to report.
    const checks = await hubs.listChecks(hub, workingBranch).catch((error) => {
      if (error instanceof GitHubRequestError && /: (404|422) /.test(error.message)) return [];
      throw error;
    });
    if (view === "badge") {
      const alert = overall(checks) === "failed" ? "Checks failed"
        : (await hubs.changesRequested(hub, workingBranch)) ? "Changes requested" : "";
      return Response.json({ alert });
    }
    return Response.json({ branch: workingBranch, checks, canRerun: await hubs.canRerun(hub) });
  });
}

export function POST(request: Request, context: Context) {
  return handle(context, async (own, hub, hubs) => {
    const id = own.project.id;
    const body = await request.json().catch(() => null);
    const action = body?.action;
    const number = body?.number;
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const text = typeof body?.body === "string" ? body.body : "";
    const invalid = () => new Response("Invalid request", { status: 400 });
    const audit = (detail: string) => recordAudit(own.db, own.project, "pull_request", detail, own.user.login);
    const names = (list: unknown): list is string[] => Array.isArray(list) && list.every((n) => typeof n === "string");
    if (title.length > 256 || text.length > MAX_TEXT) return invalid();

    if (action === "release") {
      const { branch, head, version, tag, prerelease, updateFiles, confirmed } = body;
      if (confirmed !== true || ![branch, head, version, tag].every((v) => typeof v === "string" && v.length <= 255)) return invalid();
      const paths: unknown = body.assets ?? [];
      if (!names(paths) || paths.length > 20) return invalid();
      // Read before anything is made, so that a missing file stops the release.
      const assets = paths.length ? await builtFiles(id, request, paths) : [];
      if (!assets) return new Response(msg("A file is gone, too large, or two have the same name."), { status: 409 });
      const made = await publishRelease(releaseForge(own.project.forge, hub), {
        branch, head, version, tag, notes: text, prerelease: prerelease === true, updateFiles: updateFiles === true,
        assets,
      });
      await recordAudit(own.db, own.project, "release", tag, own.user.login);
      return Response.json(made);
    }
    if (action === "create-issue") {
      if (!title) return invalid();
      const created = await hubs.createIssue(hub, title, text);
      await audit(`Opened issue #${created}`);
      return Response.json({ number: created });
    }
    if (action === "delete-branch") {
      if (body.confirmed !== true || typeof body.branch !== "string") return invalid();
      await hubs.deleteMergedBranch(hub, body.branch);
      await audit(`Deleted branch ${body.branch}`);
      return Response.json({});
    }
    if (action === "rerun") {
      if (!(Number.isSafeInteger(body.run) && body.run > 0)) return invalid();
      await hubs.rerunFailed(hub, body.run);
      return Response.json({});
    }

    if (!(Number.isSafeInteger(number) && number > 0)) return invalid();
    const isPull = body.pull === true;
    if (action === "comment") {
      if (!text.trim()) return invalid();
      await hubs.addComment(hub, number, text, isPull);
    } else if (action === "edit") {
      if (!title) return invalid();
      await hubs.editItem(hub, number, { title, body: text }, isPull);
    } else if (action === "state") {
      if (body.confirmed !== true || (body.state !== "open" && body.state !== "closed")) return invalid();
      await hubs.editItem(hub, number, { state: body.state }, isPull);
      await audit(`${body.state === "closed" ? "Closed" : "Reopened"} #${number}`);
    } else if (action === "labels") {
      if (!names(body.labels)) return invalid();
      await hubs.editItem(hub, number, { labels: body.labels }, isPull);
    } else if (action === "assignees") {
      if (!names(body.assignees)) return invalid();
      await hubs.editItem(hub, number, { assignees: body.assignees }, isPull);
    } else if (action === "review") {
      if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(body.event)) return invalid();
      if (body.event !== "APPROVE" && !text.trim()) return new Response(msg("Write what you think first."), { status: 400 });
      await hubs.reviewPull(hub, number, body.event, text);
      await audit(`Reviewed #${number}: ${body.event.toLowerCase().replace("_", " ")}`);
    } else if (action === "draft") {
      await hubs.setDraft(hub, number, body.draft === true);
    } else if (action === "merge") {
      if (body.confirmed !== true || typeof body.sha !== "string" || !["merge", "squash", "rebase"].includes(body.method)) {
        return invalid();
      }
      // Scanned here too, so that nothing is merged past a finding that was not shown.
      if (body.anyway !== true) {
        const { findings } = scanFiles((await hubs.getPull(hub, number, await viewer(own))).files);
        if (findings.length) {
          return new Response(msg("The security scan found something. Refresh, read it, and merge again."), { status: 409 });
        }
      }
      await hubs.mergePull(hub, number, body.sha, body.method);
      await audit(body.anyway === true ? `Merged #${number} despite security findings` : `Merged #${number}`);
    } else {
      return invalid();
    }
    return Response.json({});
  });
}
