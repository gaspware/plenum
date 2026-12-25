import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Card, homeTabs, Page, Tabs } from "@/components/page";
import { Centered, SignIn } from "@/components/sign-in";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { githubTokens } from "@/db/schema";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { PROBLEMS, PROVIDER_INFO } from "@/lib/agents/providers";
import { findOwner, pendingRequests, type User } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listInbox } from "@/lib/inbox";
import { missingSignInConfig } from "@/lib/config";
import { FORGE_NAMES, type ForgeId } from "@/lib/forges/config";
import { listProjects } from "@/lib/projects/create";
import { NEEDS, projectStatuses } from "@/lib/projects/status";
import { listSharedProjects } from "@/lib/projects/sharing";
import { availableUpdate } from "@/lib/updates";

import { ProjectList } from "./project-list";

export const dynamic = "force-dynamic";

const VARIABLES: Record<ReturnType<typeof missingSignInConfig>[number], string> = {
  DATABASE_URL: "Postgres connection string.",
  APP_URL: "The public address of this site, such as https://plenum.example.com.",
  APP_ENCRYPTION_KEY: "At least 32 random characters. Generate with: openssl rand -hex 32",
};

export default async function Home({ searchParams }: PageProps<"/">) {
  const missing = missingSignInConfig();
  if (missing.length > 0) return <Unconfigured missing={missing} />;
  const user = await getCurrentUser();
  if (user) return <SignedIn user={user} />;
  if (!(await findOwner(getDb()))) redirect("/setup");
  const { error } = await searchParams;
  return <SignIn error={typeof error === "string" ? error : undefined} />;
}

function Unconfigured({ missing }: { missing: ReturnType<typeof missingSignInConfig> }) {
  return (
    <Centered title="Plenum" intro="A self-hosted coding agent by Gaspware.">
      <Card className="space-y-3">
        <h2 className="font-semibold">Finish setting up the server</h2>
        <p className="text-sm">Set these environment variables, then restart Plenum.</p>
        <dl className="space-y-3 text-sm">
          {missing.map((name) => (
            <div key={name}>
              <dt className="font-mono break-all">{name}</dt>
              <dd className="text-muted-foreground">{VARIABLES[name]}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </Centered>
  );
}

async function SignedIn({ user }: { user: User }) {
  const db = getDb();
  const [token] = await db.select({ expires: githubTokens.refreshExpiresAt }).from(githubTokens)
    .where(eq(githubTokens.userId, user.id));
  const requests = user.role === "owner" ? await pendingRequests(db) : [];
  const [projects, providers, statuses, update] = await Promise.all([
    listProjects(db, user.id), discoverModels(db, user.id), projectStatuses(db, user.id),
    user.role === "owner" ? availableUpdate() : null,
  ]);
  const [shared, inbox] = await Promise.all([listSharedProjects(db, user.id), listInbox(db, user.id)]);
  const problems = providers.flatMap(({ provider, result }) =>
    !result.ok && result.reason !== "no-key" ? [`${PROVIDER_INFO[provider].label}: ${PROBLEMS[result.reason]}`] : [],
  );
  const hasModels = countModels(providers) > 0;
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page
        title="Projects"
        action={projects.length > 0 && <Button asChild size="sm"><Link href="/projects/new">New project</Link></Button>}
      >
        <Tabs label="Your work" current="/" links={homeTabs(inbox.length)} />
        {user.githubId !== null && (!token || token.expires < new Date()) && (
          <Alert>
            Your GitHub authorization has expired. <a className="underline" href="/api/auth/login">Sign in again</a>.
          </Alert>
        )}
        {update && (
          <p role="status" className="rounded-lg border p-3 text-sm">
            Plenum {update.version} is available. <Link className="underline" href="/server#update">See what changed</Link>
          </p>
        )}
        {!hasModels && (
          <Alert>
            <p><strong>No models available,</strong> so agents cannot run.</p>
            {problems.map((problem) => <p key={problem}>{problem}</p>)}
            <Link className="underline" href="/settings">Add a model key</Link>
          </Alert>
        )}
        {requests.length > 0 && (
          <Card>
            <h2 className="font-semibold">Waiting for approval</h2>
            <ul className="mt-2 space-y-2">
              {requests.map((request) => (
                <li key={`${request.provider}:${request.externalId}`}>
                  <form method="post" action="/api/access" className="flex items-center justify-between gap-4">
                    <span>{request.login} <span className="text-muted-foreground text-sm">{FORGE_NAMES[request.provider as ForgeId]}</span></span>
                    <input type="hidden" name="provider" value={request.provider} />
                    <input type="hidden" name="externalId" value={request.externalId} />
                    <Button type="submit" size="sm">Approve</Button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {shared.length > 0 && (
          <Card>
            <h2 className="font-semibold">Shared with you</h2>
            <ul className="mt-2 space-y-2 text-sm">
              {shared.map((project) => (
                <li key={project.id}>
                  <a className="underline wrap-anywhere" href={`/projects/${project.id}`}>{project.repository}</a>{" "}
                  <span className="text-muted-foreground">{project.role}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {projects.length === 0 ? (
          <Card className="space-y-3">
            <h2 className="font-semibold">Get started</h2>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                {hasModels ? "Model key added." : <Link className="underline" href="/settings">Add a model key.</Link>}
              </li>
              <li>
                Connect a code host. For GitHub, install your app on the repositories Plenum may use.
                {user.role === "owner" && <> <Link className="underline" href="/setup">Open the setup guide.</Link></>}
              </li>
              <li>Create a project from one of them.</li>
            </ol>
            <Button asChild><Link href="/projects/new">Create your first project</Link></Button>
          </Card>
        ) : (
          <ProjectList
              projects={projects.map(({ id, repository, workingBranch, baseBranch, pinned }) => {
                const { running = false, needs } = statuses.get(id) ?? {};
                return { id, repository, workingBranch, baseBranch, pinned, running, needs: needs && NEEDS[needs] };
              })}
          />
        )}
      </Page>
    </>
  );
}
