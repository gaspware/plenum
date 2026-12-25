import Link from "next/link";

import { Alert, field } from "@/components/page";
import { Centered } from "@/components/sign-in";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { findInvite } from "@/lib/auth/accounts";
import { MIN_PASSWORD } from "@/lib/auth/password";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set your password", robots: { index: false } };

export default async function Invite({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const invite = await findInvite(getDb(), token);
  if (!invite) {
    return (
      <Centered title="Link expired" intro="This link was already used or is too old. Ask the owner for a new one.">
        <Button asChild variant="outline"><Link href="/">Go to sign-in</Link></Button>
      </Centered>
    );
  }
  const { error } = await searchParams;
  return (
    <Centered title="Set your password" intro={`You sign in with ${invite.email}.`}>
      {error && <Alert>Use at least {MIN_PASSWORD} characters.</Alert>}
      <form method="post" action="/api/auth/invite" className="space-y-3">
        <input type="hidden" name="token" value={token} />
        <label className="block text-sm">
          New password
          <input type="password" name="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className={field} />
          <span className="text-muted-foreground mt-1 block text-xs">At least {MIN_PASSWORD} characters.</span>
        </label>
        <Button type="submit" className="w-full">Save and sign in</Button>
      </form>
    </Centered>
  );
}
