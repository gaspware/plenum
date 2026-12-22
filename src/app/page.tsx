import { eq } from "drizzle-orm";
import Link from "next/link";

import { AppHeader } from "@/components/app-header";
import { Logo } from "@/components/logo";
import { Alert, Card, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { githubTokens } from "@/db/schema";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { PROBLEMS, PROVIDER_INFO } from "@/lib/agents/providers";
import { pendingRequests, type User } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { missingSignInConfig } from "@/lib/config";
import { listProjects } from "@/lib/projects/create";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  refused: "This GitHub account is not allowed to sign in. The owner can approve it.",
  failed: "GitHub sign-in failed. Try again.",
  app: "GitHub refused the sign-in. Try again. If it keeps failing, check GITHUB_APP_CLIENT_ID and " +
    "GITHUB_APP_CLIENT_SECRET, and that the GitHub App has expiring user tokens enabled.",
};

const VARIABLES: Record<ReturnType<typeof missingSignInConfig>[number], string> = {
  DATABASE_URL: "Postgres connection string.",
  APP_URL: "The public address of this site, such as https://plenum.example.com.",
  APP_ENCRYPTION_KEY: "At least 32 random characters. Generate with: openssl rand -hex 32",
  GITHUB_APP_CLIENT_ID: "Client ID from your GitHub App's settings.",
  GITHUB_APP_CLIENT_SECRET: "A client secret generated in your GitHub App's settings.",
  ALLOWED_GITHUB_LOGINS: "GitHub usernames that may sign in, separated by commas.",
};

export default async function Home({ searchParams }: PageProps<"/">) {
  const user = await getCurrentUser();
  if (user) return <SignedIn user={user} />;
  const { error } = await searchParams;
  return <SignIn error={typeof error === "string" ? errors[error] : undefined} />;
}

function SignIn({ error }: { error?: string }) {
  const missing = missingSignInConfig();
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 p-6">
      <div className="space-y-1 text-center">
        <Logo className="mx-auto mb-3 h-12" />
        <h1 className="text-3xl font-semibold">Plenum</h1>
        <p className="text-muted-foreground">A self-hosted coding agent by Gaspware.</p>
      </div>
      {missing.length > 0 ? (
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
      ) : (
        <>
          {error && <Alert>{error}</Alert>}
          <Button asChild size="lg">
            {/* A plain link: the route sets a cookie, so it must not be prefetched. */}
            <a href="/api/auth/login">Sign in with GitHub</a>
          </Button>
        </>
      )}
    </main>
  );
}

async function SignedIn({ user }: { user: User }) {
  const db = getDb();
  const [token] = await db.select({ expires: githubTokens.refreshExpiresAt }).from(githubTokens)
    .where(eq(githubTokens.userId, user.id));
  const requests = user.role === "owner" ? await pendingRequests(db) : [];
  const [projects, providers] = await Promise.all([listProjects(db, user.id), discoverModels(db, user.id)]);
  const problems = providers.flatMap(({ provider, result }) =>
    !result.ok && result.reason !== "no-key" ? [`${PROVIDER_INFO[provider].label}: ${PROBLEMS[result.reason]}`] : [],
  );
  const hasModels = countModels(providers) > 0;
  return (
    <>
      <AppHeader current="/" login={user.login} />
      <Page title="Projects">
        {(!token || token.expires < new Date()) && (
          <Alert>
            Your GitHub authorization has expired. <a className="underline" href="/api/auth/login">Sign in again</a>.
          </Alert>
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
                <li key={request.githubId}>
                  <form method="post" action="/api/access" className="flex items-center justify-between gap-4">
                    <span>{request.login}</span>
                    <input type="hidden" name="githubId" value={request.githubId} />
                    <Button type="submit" size="sm">Approve</Button>
                  </form>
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
              <li>Install your GitHub App on the repositories Plenum may use. Organizations need a public app.</li>
              <li>Create a project from one of them.</li>
            </ol>
            <Button asChild><Link href="/projects/new">Create your first project</Link></Button>
          </Card>
        ) : (
          <>
            <ul className="space-y-3">
              {projects.map((project) => (
                <li key={project.id}>
                  <Card className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 grow">
                      <a className="font-semibold break-all hover:underline" href={`/projects/${project.id}`}>
                        {project.repository}
                      </a>
                      <p className="text-muted-foreground font-mono text-xs break-all">
                        {project.workingBranch} from {project.baseBranch}
                      </p>
                    </div>
                    <Button asChild size="sm"><a href={`/projects/${project.id}`}>Open</a></Button>
                    <Button asChild size="sm" variant="outline">
                      <a href={`/projects/${project.id}/settings`}>Settings</a>
                    </Button>
                  </Card>
                </li>
              ))}
            </ul>
            <Button asChild variant="outline"><Link href="/projects/new">New project</Link></Button>
          </>
        )}
      </Page>
    </>
  );
}
