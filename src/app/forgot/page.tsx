import Link from "next/link";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Alert, field } from "@/components/page";
import { Centered } from "@/components/sign-in";
import { Button } from "@/components/ui/button";
import { emailConfigured } from "@/lib/alerts/email";

export const dynamic = "force-dynamic";
export const metadata = { title: msg("Reset your password"), robots: { index: false } };

const back = <Button asChild variant="outline"><Link href="/"><T k="Back to sign-in" /></Link></Button>;

export default async function Forgot({ searchParams }: PageProps<"/forgot">) {
  const tr = await getT();
  const { sent, error } = await searchParams;
  if (sent) {
    return (
      <Centered title={tr("Check your email")} intro={tr("If that address has a password here, a reset link is on its way. It works for one hour.")}>
        {back}
      </Centered>
    );
  }
  return (
    <Centered title={tr("Reset your password")} intro={emailConfigured()
      ? tr("We email you a link to set a new one.")
      : tr("This server does not send email. Ask the owner for a reset link.")}>
      {error === "slow" && <Alert><T k="Too many tries. Wait a few minutes." /></Alert>}
      {emailConfigured() && (
        <form method="post" action="/api/auth/forgot" className="space-y-3">
          <label className="block text-sm"><T k="Email" /><input type="email" name="email" required autoComplete="username" className={field} /></label>
          <Button type="submit" className="w-full"><T k="Send link" /></Button>
        </form>
      )}
      <p className="text-muted-foreground text-center text-sm">
        <T k="Are you the owner? Run <0>node reset-password.mjs</0> in the web container on the server." c={[<code key="0" />]} />
      </p>
      {back}
    </Centered>
  );
}
