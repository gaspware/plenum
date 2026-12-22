import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Alert, Card, field, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { PROBLEMS, PROVIDER_INFO } from "@/lib/agents/providers";
import { getCredential } from "@/lib/agents/keys";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isLocalProvider } from "@/lib/local/shared";

import { claudeConfig } from "@/sandbox/config";

import { Alerts } from "./alerts";
import { LocalModels } from "./local-models";
import { Prompts } from "./prompts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

const SOURCES = { yours: "Your key", instance: "Server key" };

export default async function AccountSettings({ searchParams }: PageProps<"/settings">) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { check, saved, removed, error, alerts, claude, prompt } = await searchParams;
  const providers = await discoverModels(getDb(), user.id, { refresh: check !== undefined });
  const total = countModels(providers);
  const endpoint = await getCredential(getDb(), user.id, "openai-compatible");
  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title="Settings" intro="Plenum needs one working model key. Keys are stored encrypted and never shown again.">
        {saved !== undefined && <p role="status" className="rounded-md border p-3 text-sm">Key saved.</p>}
        {removed !== undefined && <p role="status" className="rounded-md border p-3 text-sm">Key removed.</p>}
        {error !== undefined && (
          <Alert>
            {error === "blocked" ? PROBLEMS.blocked : "Enter an http or https base URL that resolves, without a password or query."}
          </Alert>
        )}
        <p className="text-sm">
          <a className="underline" href="#alerts">Alerts</a> for finished and failed runs are at the bottom of this page.
        </p>
        {user.role === "owner" && (
          <p className="text-sm">
            <a className="underline" href="/backups">Database backups</a>: daily copies, off-server storage and test restores.
            <br />
            <a className="underline" href="/server">Server</a>: health checks and disk usage.
          </p>
        )}
        {total === 0 ? (
          <Alert>
            <strong>No models available.</strong> Add a key for one of the providers below before running an agent.
          </Alert>
        ) : (
          <p role="status" className="text-sm">
            {total} {total === 1 ? "model" : "models"} available.
          </p>
        )}
        {providers.filter((p) => !isLocalProvider(p.provider)).map(({ provider, source, result }) => (
          <Card key={provider} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{PROVIDER_INFO[provider].label}</h2>
              {source && <span className="bg-secondary rounded-full px-2 py-0.5 text-xs">{SOURCES[source]}</span>}
              {PROVIDER_INFO[provider].keyUrl && (
                <a
                  href={PROVIDER_INFO[provider].keyUrl} target="_blank" rel="noreferrer"
                  className="text-muted-foreground ml-auto text-sm underline"
                >
                  Get a key
                </a>
              )}
            </div>
            {result.ok ? (
              <details className="text-sm">
                <summary className="cursor-pointer">Connected, {result.models.length} models</summary>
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
                    Base URL
                    <input
                      type="url" name="baseUrl" defaultValue={endpoint?.baseUrl}
                      placeholder="https://api.example.com/v1" className={field}
                    />
                  </label>
                  <label className="w-full text-sm">
                    Model names (only if the API cannot list them, one per line)
                    <textarea name="models" rows={2} defaultValue={endpoint?.models?.join("\n")} className={field} />
                  </label>
                </>
              )}
              <label className="min-w-48 grow text-sm">
                {provider === "openai-compatible" ? "API key (optional, blank keeps the saved one)"
                  : source === "yours" ? "Replace your key" : "API key"}
                <input type="password" name="key" autoComplete="off" className={field} />
              </label>
              <Button type="submit">Save</Button>
              {source === "yours" && (
                <Button type="submit" variant="outline" name="remove" value="1">Remove</Button>
              )}
            </form>
          </Card>
        ))}
        <LocalModels />
        <Button asChild variant="outline" size="sm">
          {/* A plain link, so the providers are asked again. */}
          <a href="/settings?check">Check again</a>
        </Button>
        {claudeConfig().enabled && (
          <Card className="space-y-3">
            <h2 className="font-semibold">Claude Code</h2>
            {claude === "signed-out" && <p role="status" className="text-sm">The saved login was deleted.</p>}
            {claude === "failed" && <p role="alert" className="text-destructive text-sm">Could not delete the login. Try again.</p>}
            <p className="text-muted-foreground text-sm">
              You sign in inside a task, under Claude Code next to the terminal. The login stays on this server until you delete it
              here, which also closes your running Claude Code sessions.
            </p>
            <form method="post" action="/api/settings/claude">
              <Button type="submit" variant="outline">Sign out of Claude Code</Button>
            </form>
          </Card>
        )}
        <Prompts userId={user.id} result={typeof prompt === "string" ? prompt : undefined} />
        <Alerts userId={user.id} result={typeof alerts === "string" ? alerts : undefined} />
      </Page>
    </>
  );
}
