import { ChevronDown } from "lucide-react";
import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Alert, Card, field, OWNER_PAGES, Page, Tabs } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { PROBLEMS, PROVIDER_INFO } from "@/lib/agents/providers";
import { getCredential } from "@/lib/agents/keys";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isLocalProvider } from "@/lib/local/shared";
import { listApiTokens } from "@/lib/api-tokens";
import { listRunners } from "@/lib/runners";
import { VERSION } from "@/lib/updates";
import { appUrl } from "@/lib/config";

import { cn } from "@/lib/utils";
import { AGENTS } from "@/lib/terminal/agents";
import { enabledAgents } from "@/sandbox/config";

import { ApiTokens } from "./api-tokens";
import { Computers } from "./computers";
import { Alerts } from "./alerts";
import { Chat } from "./chat";
import { Coolify } from "./coolify";
import { SoundKey } from "./sound-key";
import { Forges } from "./forges";
import { Language } from "./language";
import { ProviderCheck } from "./check";
import { LocalModels } from "./local-models";
import { Prompts } from "./prompts";
import { CustomAgents } from "./agents";
import { SharedRules } from "./rules";
import { Skills } from "./skills";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Settings")) });

const SOURCES = { yours: msg("Your key"), instance: msg("Server key") };

export default async function AccountSettings({ searchParams }: PageProps<"/settings">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { check, saved, removed, error, alerts, claude, prompt, skill, agent, connected, failed, chat, coolify, rules } = await searchParams;
  const providers = await discoverModels(getDb(), user.id, { refresh: check !== undefined });
  const total = countModels(providers);
  const endpoint = await getCredential(getDb(), user.id, "openai-compatible");
  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title={tr("Settings")} intro={tr("Plenum needs one working model key. Keys are stored encrypted and never shown again.")}>
        {user.role === "owner" && <Tabs label={tr("Settings pages")} current="/settings" links={OWNER_PAGES} />}
        {saved !== undefined && <p role="status" className="rounded-md border p-3 text-sm"><T k="Key saved." /></p>}
        {removed !== undefined && <p role="status" className="rounded-md border p-3 text-sm"><T k="Key removed." /></p>}
        {error !== undefined && (
          <Alert>
            {error === "blocked" ? PROBLEMS.blocked : <T k={"Enter an http or https base URL that resolves, without a password or query."} />}
          </Alert>
        )}
        {total === 0 ? (
          <Alert>
            <T k="<0>No models available.</0> Add a key for one of the providers below before running an agent." c={[<strong key="0" />]} />
          </Alert>
        ) : (
          <p role="status" className="text-sm">
            <T k="{total} {a1} available. <0>Check again</0>" v={{ total: total, a1: total === 1 ? tr("model") : tr("models") }} c={[<a key="0" className="underline" href="/settings?check" />]} />
          </p>
        )}
        <Tabs
          label={tr("Sections")} sticky
          links={[["#models", tr("Models")], ["#account", tr("Account")], ["#connections", tr("Connections")], ["#agents", tr("Prompts and agents")], ["#alerts", tr("Alerts")]]}
        />
        <div id="models" className="scroll-mt-20 space-y-3">
          {providers.filter((p) => !isLocalProvider(p.provider)).map(({ provider, source, result }) => (
            <Card key={provider} className="p-0 sm:p-0">
            {/* Folded until there is something to see, so six providers fit on a screen. */}
            <details className="group" open={!result.ok && result.reason !== "no-key"}>
              <summary className="flex list-none items-center gap-2 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold">{tr(PROVIDER_INFO[provider].label)}</h2>
                {source && <span className="bg-secondary rounded-full px-2 py-0.5 text-xs">{tr(SOURCES[source])}</span>}
                <span className={cn("ml-auto text-sm", result.ok ? "text-foreground" : result.reason === "no-key" ? "text-muted-foreground" : "text-destructive")}>
                  {result.ok ? `${result.models.length} ${result.models.length === 1 ? tr("model") : tr("models")}` : result.reason === "no-key" ? <T k={"Add key"} /> : <T k={"Problem"} />}
                </span>
                <ChevronDown aria-hidden className="text-muted-foreground size-4 transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-3 border-t px-4 py-4 sm:px-5">
                {PROVIDER_INFO[provider].keyUrl && (
                  <a
                    href={PROVIDER_INFO[provider].keyUrl} target="_blank" rel="noreferrer"
                    className="text-primary block w-fit text-sm underline"
                  >
                    <T k="Get a key" />
                  </a>
                )}
              {result.ok ? (
                <details className="text-sm">
                  <summary className="cursor-pointer"><T k="Connected, {length} models" v={{ length: result.models.length }} /></summary>
                  <ul className="mt-2 max-h-48 overflow-y-auto font-mono text-xs">
                    {result.models.map((model) => <li key={model}>{model}</li>)}
                  </ul>
                </details>
              ) : (
                <p className={result.reason === "no-key" ? "text-muted-foreground text-sm" : "text-destructive text-sm"}>
                  {PROBLEMS[result.reason]}
                </p>
              )}
              <form method="post" action="/api/settings/keys" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="provider" value={provider} />
                {provider === "openai-compatible" && (
                  <>
                    <label className="w-full text-sm">
                      <T k="Base URL" />
                      <input
                        type="url" name="baseUrl" defaultValue={endpoint?.baseUrl}
                        placeholder={tr("https://api.example.com/v1")} className={field}
                      />
                    </label>
                    <label className="w-full text-sm">
                      <T k="Model names (only if the API cannot list them, one per line)" />
                      <textarea name="models" rows={2} defaultValue={endpoint?.models?.join("\n")} className={field} />
                    </label>
                  </>
                )}
                <label className="min-w-48 grow text-sm">
                  {provider === "openai-compatible" ? <T k={"API key (optional, blank keeps the saved one)"} />
                    : source === "yours" ? <T k={"Replace your key"} /> : <T k={"API key"} />}
                  <input type="password" name="key" autoComplete="off" className={field} />
                </label>
                <Button type="submit"><T k="Save" /></Button>
                {source === "yours" && (
                  <Button type="submit" variant="outline" name="remove" value="1"><T k="Remove" /></Button>
                )}
              </form>
              </div>
            </details>
            </Card>
          ))}
          <LocalModels />
          <ProviderCheck />
        </div>
        {/* Plain links, so the providers are asked again. */}
        {total === 0 && <Button asChild variant="outline" size="sm"><a href="/settings?check"><T k="Check again" /></a></Button>}
        {enabledAgents().length > 0 && (
          <Card className="space-y-3">
            <h2 className="font-semibold"><T k="Terminal agents" /></h2>
            {claude === "signed-out" && <p role="status" className="text-sm"><T k="The saved login was deleted." /></p>}
            {claude === "failed" && <p role="alert" className="text-destructive text-sm"><T k="Could not delete the login. Try again." /></p>}
            <p className="text-muted-foreground text-sm">
              <T k="You sign in inside a task, next to the terminal. Each login stays on this server until you delete it here, which also closes that agent’s running sessions." />
            </p>
            <div className="flex flex-wrap gap-2">
              {enabledAgents().map((agent) => (
                <form key={agent} method="post" action="/api/settings/claude">
                  <input type="hidden" name="agent" value={agent} />
                  <Button type="submit" variant="outline"><T k="Sign out of {name}" v={{ name: AGENTS[agent].name }} /></Button>
                </form>
              ))}
            </div>
          </Card>
        )}
        <div id="account" className="scroll-mt-20 space-y-6">
          <Card className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold"><T k="Sign-in and security" /></h2>
            <Button asChild size="sm" variant="outline"><a href="/settings/security"><T k="Passwords, passkeys, two-factor" /></a></Button>
          </Card>
          <Language chosen={user.locale} />
          <Computers initial={await listRunners(getDb(), user.id)} origin={appUrl("").toString().replace(/\/$/, "")} version={VERSION} />
          <ApiTokens initial={await listApiTokens(getDb(), user.id)} origin={appUrl("").toString().replace(/\/$/, "")} />
        </div>
        <div id="connections" className="scroll-mt-20 space-y-6 empty:hidden">
          <Forges userId={user.id} connected={connected} failed={failed} />
          <SoundKey userId={user.id} />
          <Coolify userId={user.id} result={typeof coolify === "string" ? coolify : undefined} />
        </div>
        <div id="agents" className="scroll-mt-20 space-y-6">
          <SharedRules userId={user.id} result={typeof rules === "string" ? rules : undefined} />
          <Prompts userId={user.id} result={typeof prompt === "string" ? prompt : undefined} />
          <Skills userId={user.id} result={typeof skill === "string" ? skill : undefined} />
          <CustomAgents userId={user.id} result={typeof agent === "string" ? agent : undefined} />
        </div>
        <div id="alerts" className="scroll-mt-20 space-y-6">
          <Alerts userId={user.id} result={typeof alerts === "string" ? alerts : undefined} />
          <Chat userId={user.id} result={typeof chat === "string" ? chat : undefined} />
        </div>
      </Page>
    </>
  );
}
