import { eq } from "drizzle-orm";
import { msg } from "@/lib/i18n";
import { redirect } from "next/navigation";

import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { Alert, Card, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { passkeys } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth/current-user";
import { emailConfigured } from "@/lib/alerts/email";
import { githubSignIn } from "@/lib/config";

import { EmailStatus } from "./email-status";
import { Security } from "./security";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Sign-in and security")) });

export default async function SecurityPage({ searchParams }: PageProps<"/settings/security">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { error, confirm } = await searchParams;
  const keys = await getDb().select().from(passkeys).where(eq(passkeys.userId, user.id)).orderBy(passkeys.createdAt);
  return (
    <>
      <AppHeader current="/settings" login={user.login} />
      <Page title={tr("Sign-in and security")} back={{ href: "/settings", label: tr("Settings") }}>
        {error === "github" && <Alert><T k="That GitHub account is connected to another Plenum account, or you already have one." /></Alert>}
        {githubSignIn() && (
          <Card className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span><span className="font-medium"><T k="GitHub" /></span> <span className="text-muted-foreground">{user.githubId === null ? <T k={"Not connected"} /> : user.login}</span></span>
            {user.githubId === null && <Button asChild size="sm"><a href="/api/auth/login"><T k="Connect" /></a></Button>}
          </Card>
        )}
        {user.email && (
          <EmailStatus
            email={user.email} confirmed={Boolean(user.emailVerifiedAt)} canSend={emailConfigured()}
            token={typeof confirm === "string" ? confirm : undefined}
          />
        )}
        <Security
          email={user.email ?? ""} hasPassword={Boolean(user.passwordHash)} totp={Boolean(user.totpEnabledAt)}
          recoveryLeft={user.recoveryCodes?.length ?? 0}
          passkeys={keys.map((k) => ({ id: k.id, name: k.name, added: k.createdAt.toISOString().slice(0, 10) }))}
        />
      </Page>
    </>
  );
}
