import Link from "next/link";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Card, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, GitHubConfigError, type Owner, type Repository } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";

import { listOwners } from "@/lib/projects/new-repository";

import { NewRepository } from "./new-repository";
import { Repositories } from "./repositories";
import { Source } from "./source";

export const dynamic = "force-dynamic";
export const metadata = { title: "New project" };

const errors: Record<string, string> = {
  repository: "That repository is not available to you.",
  branch: "Enter a valid branch name.",
  "default-branch": "Plenum does not push to the default branch. Start a new branch from it instead.",
  "branch-exists": "That branch already exists. Pick it in the Branch list, or use another name.",
  "missing-branch": "That branch does not exist in the repository.",
  clone: "Could not clone the repository. Check that Docker is running on the server. The server log has the reason.",
  github: "The request to GitHub failed. Try again. If it keeps failing, the server log has the reason.",
  setup: "The GitHub App is not set up correctly on the server. The server log has the reason.",
  reauth: "Sign in with GitHub again.",
};

export default async function NewProject({ searchParams }: PageProps<"/projects/new">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { error } = await searchParams;
  let message = typeof error === "string" ? errors[error] : undefined;
  let repositories: Repository[] = [];
  let owners: Owner[] = [];
  try {
    const deps = { db: getDb(), github, app: githubApp };
    [repositories, owners] = await Promise.all([listRepositories(deps, user.id), listOwners(deps, user.id)]);
  } catch (e) {
    const reauth = e instanceof ReauthRequiredError || e instanceof GitHubAuthError;
    message = errors[reauth ? "reauth" : "github"];
  }
  // Asked here so that wrong app settings show before a repository is picked.
  let installUrl = "https://github.com/settings/installations";
  try {
    installUrl = `https://github.com/apps/${await githubApp.appSlug()}/installations/new`;
  } catch (e) {
    if (e instanceof GitHubConfigError) message = e.message;
  }
  const noModels = countModels(await discoverModels(getDb(), user.id)) === 0;
  const existing = (
    <>
      {repositories.length > 0 && <Repositories repositories={repositories} />}
      {!message && repositories.length === 0 && (
        <Card className="space-y-3 text-sm">
          <h2 className="text-base font-semibold">No repositories yet</h2>
          <p>Plenum only sees repositories where your GitHub App is installed.</p>
          <p>
            For an organization&apos;s repositories, the app must be public. A private app can only be installed on
            the account that owns it. Change this under the app&apos;s settings, in Advanced.
          </p>
          <Button asChild><a href={installUrl} target="_blank" rel="noreferrer">Install the GitHub App</a></Button>
          <p className="text-muted-foreground">Reload this page afterwards.</p>
        </Card>
      )}
      {repositories.length > 0 && (
        <p className="text-muted-foreground text-sm">
          Missing a repository?{" "}
          <a className="underline" href={installUrl} target="_blank" rel="noreferrer">
            Change the GitHub App installation
          </a>
          , then reload. For an organization, the app must be public.
        </p>
      )}
    </>
  );
  return (
    <>
      <AppHeader login={user.login} />
      <Page title="New project" intro="Pick a repository or create one. Plenum clones it and works there.">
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
        {owners.length > 0 ? <Source existing={existing} create={<NewRepository owners={owners} />} /> : existing}
      </Page>
    </>
  );
}
