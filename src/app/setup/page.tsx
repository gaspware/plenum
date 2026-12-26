import Link from "next/link";
import { browserT } from "@/lib/i18n";
import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Alert, Card, field, Page } from "@/components/page";
import { Centered, ProviderButtons } from "@/components/sign-in";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { countModels, discoverModels } from "@/lib/agents/discovery";
import { findOwner, type User } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { MIN_PASSWORD } from "@/lib/auth/password";
import { signInWays } from "@/lib/auth/ways";
import { allowedForgeLogins, allowedLogins, githubSignIn, missingSignInConfig } from "@/lib/config";
import { listForgeAccounts } from "@/lib/forges/accounts";
import { configuredForges } from "@/lib/forges/config";
import { runChecks } from "@/lib/server/health";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Set up Plenum")) });

const errors: Record<string, string> = {
  code: msg("That setup code is not right. It is printed in the server log when Plenum starts."),
  invalid: browserT("Enter an email address and a password of at least {MIN_PASSWORD} characters.", { MIN_PASSWORD: MIN_PASSWORD }),
  slow: msg("Too many tries. Wait a few minutes."),
};

export default async function Setup({ searchParams }: PageProps<"/setup">) {
  if (missingSignInConfig().length > 0) redirect("/");
  const query = await searchParams;
  const user = await getCurrentUser();
  if (user?.role === "owner") return <Guide user={user} check={query.check !== undefined} />;
  if (await findOwner(getDb())) redirect("/");
  return <CreateOwner error={typeof query.error === "string" ? errors[query.error] : undefined} />;
}

async function CreateOwner({ error }: { error?: string }) {
  const tr = await getT();
  // Signing in with a provider makes the owner only for a username its allowlist names.
  const listed = (githubSignIn() && allowedLogins().size > 0) ||
    configuredForges().some((forge) => allowedForgeLogins(forge).size > 0);
  return (
    <Centered title={tr("Set up Plenum")} intro={tr("Create the owner account. It controls this server.")}>
      {error && <Alert>{tr(error)}</Alert>}
      {listed && <div className="flex flex-col gap-2"><ProviderButtons /></div>}
      <form method="post" action="/api/auth/setup" className="space-y-3 border-t pt-4">
        <label className="block text-sm">
          <T k="Setup code<0/><1>In the server log: search for “Setup code”.</1>" c={[<input key="0" name="code" required autoComplete="off" className={field} />, <span key="1" className="text-muted-foreground text-xs" />]} />
        </label>
        <label className="block text-sm"><T k="Email" /><input type="email" name="email" required autoComplete="username" className={field} /></label>
        <label className="block text-sm">
          <T k="Password<0/><1>At least {MIN_PASSWORD} characters.</1>" v={{ MIN_PASSWORD: MIN_PASSWORD }} c={[<input key="0" type="password" name="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className={field} />, <span key="1" className="text-muted-foreground mt-1 block text-xs" />]} />
        </label>
        <Button type="submit" className="w-full"><T k="Create owner account" /></Button>
      </form>
    </Centered>
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-2 text-sm">
      <h2 className="text-base font-semibold">{done ? "✓ " : ""}{title}<span className="sr-only">{done ? <T k={" (done)"} /> : ""}</span></h2>
      {children}
    </Card>
  );
}

async function Guide({ user, check }: { user: User; check: boolean }) {
  const tr = await getT();
  const db = getDb();
  const [providers, accounts, ways, checks] = await Promise.all([
    discoverModels(db, user.id), listForgeAccounts(db, user.id), signInWays(db, user), check ? runChecks(db) : null,
  ]);
  const hasModels = countModels(providers) > 0;
  const hasHost = user.githubId !== null || accounts.length > 0;
  return (
    <>
      <AppHeader login={user.login} />
      <Page title={tr("Set up Plenum")} intro={tr("Four steps. You can leave and come back at any time.")}>
        <Step done={hasModels} title={tr("1. Model key")}>
          <p><T k="Agents need one working model key." /></p>
          <Button asChild size="sm" variant={hasModels ? "outline" : "default"}><Link href="/settings"><T k="Model keys" /></Link></Button>
        </Step>
        <Step done={hasHost} title={tr("2. Code host")}>
          {!githubSignIn() && configuredForges().length === 0 ? (
            <p><T k="Set the GitHub App, GitLab or Gitea variables on the server, then restart. See docs/install.md." /></p>
          ) : (
            <p><T k="Projects are made from repositories on GitHub, GitLab or Gitea." /></p>
          )}
          <div className="flex flex-wrap gap-2">
            {githubSignIn() && user.githubId === null && <Button asChild size="sm"><a href="/api/auth/login"><T k="Connect GitHub" /></a></Button>}
            {configuredForges().length > 0 && <Button asChild size="sm" variant="outline"><Link href="/settings"><T k="Connected accounts" /></Link></Button>}
          </div>
        </Step>
        <Step done={Boolean(checks?.every((c) => c.state !== "failed"))} title={tr("3. Server checks")}>
          {checks && (
            <ul className="space-y-1">
              {checks.map((c) => (
                <li key={c.name} className={c.state === "failed" ? "text-destructive" : ""}>
                  {c.state === "ok" ? "✓" : c.state === "warning" ? "⚠" : "✕"} <span className="font-medium">{c.name}</span>
                  <span className="text-muted-foreground block break-words">{c.detail}</span>
                </li>
              ))}
            </ul>
          )}
          <Button asChild size="sm" variant="outline"><a href="/setup?check"><T k="Run checks" /></a></Button>
        </Step>
        <Step done={Boolean(user.totpEnabledAt) || ways > 1} title={tr("4. Protect your account")}>
          <p><T k="Add a passkey or two-factor codes. A second way to sign in also keeps you from being locked out." /></p>
          <Button asChild size="sm" variant="outline"><Link href="/settings/security"><T k="Sign-in and security" /></Link></Button>
        </Step>
        <Button asChild><Link href="/"><T k="Done" /></Link></Button>
      </Page>
    </>
  );
}
