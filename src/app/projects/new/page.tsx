import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Page } from "@/components/page";
import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, type Repository } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";

import { Repositories } from "./repositories";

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
  const noModels = countModels(await discoverModels(getDb(), user.id)) === 0;
  return (
    <>
      <AppHeader login={user.login} />
      <Page title="New project" intro="Pick a repository. Plenum clones it and works on its own branch.">
        {noModels && (
          <Alert>
            <strong>No models available.</strong> You can create the project, but agents cannot run until you{" "}
            <Link className="underline" href="/settings">add a model key</Link>.
          </Alert>
        )}
        {message && (
          <Alert>
            {message}{" "}
            {message === errors.reauth && <a className="underline" href="/api/auth/login">Sign in again</a>}
          </Alert>
        )}
        {repositories.length > 0 && <Repositories repositories={repositories} />}
        {!message && repositories.length === 0 && (
          <p>No repositories yet. Install your GitHub App on the ones Plenum may use.</p>
        )}
        <p className="text-muted-foreground text-sm">
          Missing a repository?{" "}
          <a className="underline" href="https://github.com/settings/installations" target="_blank" rel="noreferrer">
            Change the GitHub App installation
          </a>
          , then reload.
        </p>
      </Page>
    </>
  );
}
