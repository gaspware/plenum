import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, type Repository } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  repository: "That repository is not available to you.",
  branch: "Enter a valid branch name.",
  clone: "Could not clone the repository. Check that the branch exists.",
  github: "GitHub could not be reached. Try again.",
  reauth: "Sign in with GitHub again.",
};

export default async function NewProject({ searchParams }: PageProps<"/projects/new">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { error } = await searchParams;
  let message = typeof error === "string" ? errors[error] : undefined;
  let repositories: Repository[] = [];
  try {
    repositories = await listRepositories({ db: getDb(), github, app: githubApp }, user.id);
  } catch (e) {
    const reauth = e instanceof ReauthRequiredError || e instanceof GitHubAuthError;
    message = errors[reauth ? "reauth" : "github"];
  }
  return (
    <main className="mx-auto w-full max-w-xl space-y-4 p-6">
      <h1 className="text-2xl font-semibold">New project</h1>
      {message && <p role="alert" className="text-destructive">{message}</p>}
      {message === errors.reauth && <a className="underline" href="/api/auth/login">Sign in again</a>}
      {!message && repositories.length === 0 && (
        <p>No repositories. Install the GitHub App on the ones Plenum may use.</p>
      )}
      <ul className="space-y-3">
        {repositories.map((repository) => (
          <li key={repository.id}>
            <form method="post" action="/api/projects" className="flex flex-wrap items-end gap-2">
              <span className="grow">{repository.fullName}</span>
              <input type="hidden" name="repositoryId" value={repository.id} />
              <label className="text-sm">
                Base branch
                <input
                  name="baseBranch" defaultValue={repository.defaultBranch} required
                  className="ml-2 rounded-md border p-1"
                />
              </label>
              <Button type="submit" size="sm">Create</Button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  );
}
