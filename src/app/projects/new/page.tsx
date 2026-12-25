import Link from "next/link";
import { browserT } from "@/lib/i18n";
import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Alert, Card, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { withForge } from "@/lib/forges";
import { githubSignIn } from "@/lib/config";
import { listForgeAccounts } from "@/lib/forges/accounts";
import { FORGE_NAMES, forgeConfig, isOtherForge, type ForgeId } from "@/lib/forges/config";
import { github, GitHubAuthError } from "@/lib/github";
import { githubApp, GitHubConfigError, type Owner, type Repository } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";

import { listOwners } from "@/lib/projects/new-repository";
import { enabledAgents } from "@/sandbox/config";

import { NewRepository } from "./new-repository";
import { Repositories } from "./repositories";
import { Source } from "./source";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("New project")) });

const errors: Record<string, string> = {
  repository: msg("That repository is not available to you."),
  branch: msg("Enter a valid branch name."),
  "default-branch": msg("Plenum does not push to the default branch. Start a new branch from it instead."),
  "branch-exists": msg("That branch already exists. Pick it in the Branch list, or use another name."),
  "missing-branch": msg("That branch does not exist in the repository."),
  clone: msg("Could not clone the repository. Check that Docker is running on the server. The server log has the reason."),
  github: msg("The request to GitHub failed. Try again. If it keeps failing, the server log has the reason."),
  setup: msg("The GitHub App is not set up correctly on the server. The server log has the reason."),
  reauth: msg("Sign in with GitHub again."),
};

/** The same messages where they would name GitHub. */
const forgeErrors = (name: string): Record<string, string> => ({
  ...errors,
  github: browserT("The request to {name} failed. Try again. If it keeps failing, the server log has the reason.", { name: name }),
  reauth: browserT("Connect {name} again in Settings.", { name: name }),
});

export default async function NewProject({ searchParams }: PageProps<"/projects/new">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const query = await searchParams;
  const { error } = query;
  // A quick chat to carry into the new project.
  const chat = typeof query.chat === "string" && /^[0-9a-f-]{36}$/i.test(query.chat) ? query.chat : undefined;
  const connected = (await listForgeAccounts(getDb(), user.id)).map((a) => a.forge).filter(isOtherForge)
    .filter((forge) => forgeConfig(forge));
  const forge: ForgeId = connected.find((id) => id === query.forge) ?? (user.githubId === null ? connected[0] : undefined) ?? "github";
  const other = isOtherForge(forge);
  const texts = other ? forgeErrors(FORGE_NAMES[forge]) : errors;
  let message = typeof error === "string" ? texts[error] : undefined;
  let repositories: Repository[] = [];
  let owners: Owner[] = [];
  try {
    const deps = withForge({ db: getDb(), github, app: githubApp }, forge, user.id);
    [repositories, owners] = await Promise.all([listRepositories(deps, user.id), listOwners(deps, user.id)]);
  } catch (e) {
    const reauth = e instanceof ReauthRequiredError || e instanceof GitHubAuthError;
    message = texts[reauth ? "reauth" : "github"];
  }
  message &&= tr(message);
  // Asked here so that wrong app settings show before a repository is picked.
  let installUrl = "https://github.com/settings/installations";
  try {
    if (!other) installUrl = `https://github.com/apps/${await githubApp.appSlug()}/installations/new`;
  } catch (e) {
    if (e instanceof GitHubConfigError) message = e.message;
  }
  // An email account with no code host yet: say what to do, not which GitHub variables are missing.
  const noHost = forge === "github" && user.githubId === null;
  if (noHost) message = undefined;
  const claude = enabledAgents().length > 0;
  const noModels = countModels(await discoverModels(getDb(), user.id)) === 0;
  const existing = (
    <>
      {repositories.length > 0 && <Repositories key={forge} repositories={repositories} forge={forge} claude={claude} chat={chat} />}
      {!message && repositories.length === 0 && other && (
        <Card className="text-sm"><T k="No repository on {a0} that you can push to." v={{ a0: FORGE_NAMES[forge] }} /></Card>
      )}
      {!message && !noHost && repositories.length === 0 && !other && (
        <Card className="space-y-3 text-sm">
          <h2 className="text-base font-semibold"><T k="No repositories yet" /></h2>
          <p><T k="Plenum only sees repositories where your GitHub App is installed." /></p>
          <p>
            <T k="For an organization’s repositories, the app must be public. A private app can only be installed on the account that owns it. Change this under the app’s settings, in Advanced." />
          </p>
          <Button asChild><a href={installUrl} target="_blank" rel="noreferrer"><T k="Install the GitHub App" /></a></Button>
          <p className="text-muted-foreground"><T k="Reload this page afterwards." /></p>
        </Card>
      )}
      {repositories.length > 0 && !other && (
        <p className="text-muted-foreground text-sm">
          <T k="Missing a repository? <0>Change the GitHub App installation</0>, then reload. For an organization, the app must be public." c={[<a key="0" className="underline" href={installUrl} target="_blank" rel="noreferrer" />]} />
        </p>
      )}
    </>
  );
  return (
    <>
      <AppHeader login={user.login} />
      <Page title={tr("New project")} intro={tr("Pick a repository or create one. Plenum clones it and works there.")}>
        {noModels && (
          <Alert>
            <T k="<0>No models available.</0> You can create the project, but agents cannot run until you <1>add a model key</1>." c={[<strong key="0" />, <Link key="1" className="underline" href="/settings" />]} />
          </Alert>
        )}
        {noHost && (
          <Card className="space-y-3 text-sm">
            <h2 className="text-base font-semibold"><T k="Connect a code host first" /></h2>
            <p><T k="Projects live in a GitHub, GitLab or Gitea repository." /></p>
            {githubSignIn()
              ? <Button asChild><a href="/api/auth/login"><T k="Connect GitHub" /></a></Button>
              : <p><T k="Set up GitHub, GitLab or Gitea on the server (see docs/install.md), then restart Plenum." /></p>}
            {(forgeConfig("gitlab") || forgeConfig("gitea")) && (
              <p className="text-muted-foreground">
                <T k="GitLab and Gitea are connected in <0>Settings</0>." c={[<Link key="0" className="underline" href="/settings#connections" />]} />
              </p>
            )}
          </Card>
        )}
        {message && (
          <Alert>
            {message}{" "}
            {message === texts.reauth && (
              <a className="underline" href={other ? `/api/forges/${forge}/connect` : "/api/auth/login"}>
                {other ? <T k={"Connect again"} /> : <T k={"Sign in again"} />}
              </a>
            )}
          </Alert>
        )}
        {connected.length > 0 && (
          <Tabs
            label={tr("Where the repository is")} current={`${other ? `/projects/new?forge=${forge}` : "/projects/new"}${chat ? `${other ? "&" : "?"}chat=${chat}` : ""}`}
            links={[
              [`/projects/new${chat ? `?chat=${chat}` : ""}`, "GitHub"],
              ...connected.map((id) =>
                [`/projects/new?forge=${id}${chat ? `&chat=${chat}` : ""}`, FORGE_NAMES[id]] as [string, string]),
            ]}
          />
        )}
        {owners.length > 0
          ? <Source key={forge} existing={existing} create={<NewRepository owners={owners} forge={forge} claude={claude} chat={chat} />} />
          : existing}
      </Page>
    </>
  );
}
