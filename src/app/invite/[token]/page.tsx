import Link from "next/link";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Alert, field } from "@/components/page";
import { Centered } from "@/components/sign-in";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { findInvite } from "@/lib/auth/accounts";
import { MIN_PASSWORD } from "@/lib/auth/password";

export const dynamic = "force-dynamic";
export const metadata = { title: msg("Set your password"), robots: { index: false } };

export default async function Invite({ params, searchParams }: PageProps<"/invite/[token]">) {
  const tr = await getT();
  const { token } = await params;
  const invite = await findInvite(getDb(), token);
  if (!invite) {
    return (
      <Centered title={tr("Link expired")} intro={tr("This link was already used or is too old. Ask the owner for a new one.")}>
        <Button asChild variant="outline"><Link href="/"><T k="Go to sign-in" /></Link></Button>
      </Centered>
    );
  }
  const { error } = await searchParams;
  return (
    <Centered title={tr("Set your password")} intro={tr("You sign in with {email}.", { email: invite.email })}>
      {error && <Alert><T k="Use at least {MIN_PASSWORD} characters." v={{ MIN_PASSWORD: MIN_PASSWORD }} /></Alert>}
      <form method="post" action="/api/auth/invite" className="space-y-3">
        <input type="hidden" name="token" value={token} />
        <label className="block text-sm">
          <T k="New password<0/><1>At least {MIN_PASSWORD} characters.</1>" v={{ MIN_PASSWORD: MIN_PASSWORD }} c={[<input key="0" type="password" name="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className={field} />, <span key="1" className="text-muted-foreground mt-1 block text-xs" />]} />
        </label>
        <Button type="submit" className="w-full"><T k="Save and sign in" /></Button>
      </form>
    </Centered>
  );
}
