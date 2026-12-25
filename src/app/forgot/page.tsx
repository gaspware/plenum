import Link from "next/link";

import { Alert, field } from "@/components/page";
import { Centered } from "@/components/sign-in";
import { Button } from "@/components/ui/button";
import { emailConfigured } from "@/lib/alerts/email";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset your password", robots: { index: false } };

const back = <Button asChild variant="outline"><Link href="/">Back to sign-in</Link></Button>;

export default async function Forgot({ searchParams }: PageProps<"/forgot">) {
  const { sent, error } = await searchParams;
  if (sent) {
    return (
      <Centered title="Check your email" intro="If that address has a password here, a reset link is on its way. It works for one hour.">
        {back}
      </Centered>
    );
  }
  return (
    <Centered title="Reset your password" intro={emailConfigured()
      ? "We email you a link to set a new one."
      : "This server does not send email. Ask the owner for a reset link."}>
      {error === "slow" && <Alert>Too many tries. Wait a few minutes.</Alert>}
      {emailConfigured() && (
        <form method="post" action="/api/auth/forgot" className="space-y-3">
          <label className="block text-sm">Email<input type="email" name="email" required autoComplete="username" className={field} /></label>
          <Button type="submit" className="w-full">Send link</Button>
        </form>
      )}
      <p className="text-muted-foreground text-center text-sm">
        Are you the owner? Run <code>node reset-password.mjs</code> in the web container on the server.
      </p>
      {back}
    </Centered>
  );
}
