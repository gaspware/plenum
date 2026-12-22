import { eq } from "drizzle-orm";
import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { githubTokens } from "@/db/schema";
import { pendingRequests, type User } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { missingSignInConfig } from "@/lib/config";
import { listProjects } from "@/lib/projects/create";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  refused: "This GitHub account is not allowed to sign in. The owner can approve it.",
  failed: "GitHub sign-in failed. Try again.",
};

export default async function Home({ searchParams }: PageProps<"/">) {
  const user = await getCurrentUser();
  const { error } = await searchParams;
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-3xl font-semibold">Plenum</h1>
      <p className="text-muted-foreground">A self-hosted coding agent by Gaspware.</p>
      {user ? <SignedIn user={user} /> : <SignIn error={typeof error === "string" ? errors[error] : undefined} />}
    </main>
  );
}

function SignIn({ error }: { error?: string }) {
  const missing = missingSignInConfig();
  if (missing.length > 0) {
    return (
      <div className="max-w-md">
        <p>Sign-in is closed. Set these variables and restart:</p>
        <ul className="mt-2 font-mono text-sm">
          {missing.map((name) => <li key={name}>{name}</li>)}
        </ul>
      </div>
    );
  }
  return (
    <>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button asChild>
        {/* A plain link: the route sets a cookie, so it must not be prefetched. */}
        <a href="/api/auth/login">Sign in with GitHub</a>
      </Button>
    </>
  );
}

async function SignedIn({ user }: { user: User }) {
  const db = getDb();
  const [token] = await db.select({ expires: githubTokens.refreshExpiresAt }).from(githubTokens)
    .where(eq(githubTokens.userId, user.id));
  const requests = user.role === "owner" ? await pendingRequests(db) : [];
  const projects = await listProjects(db, user.id);
  return (
    <>
      <p>Signed in as {user.login}</p>
      {(!token || token.expires < new Date()) && (
        <p role="alert" className="text-destructive">
          Your GitHub authorization has expired. <a className="underline" href="/api/auth/login">Sign in again</a>.
        </p>
      )}
      {requests.length > 0 && (
        <section>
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
        </section>
      )}
      <section>
        <h2 className="font-semibold">Projects</h2>
        <ul className="mt-2">
          {projects.map((project) => (
            <li key={project.id}>
              <a className="underline" href={`/projects/${project.id}`}>{project.repository}</a>
              : {project.workingBranch} from {project.baseBranch}{" · "}
              <a className="underline" href={`/projects/${project.id}/settings`}>Settings</a>
            </li>
          ))}
        </ul>
        <Link className="underline" href="/projects/new">New project</Link>
      </section>
      <ThemeToggle />
      <a className="underline" href="/settings">Account settings</a>
      <Link className="underline" href="/audit">Audit trail</Link>
      <form method="post" action="/api/auth/logout">
        <Button type="submit" variant="outline">Sign out</Button>
      </form>
    </>
  );
}
