import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { Alert, field } from "@/components/page";
import { Centered } from "@/components/sign-in";
import { PasskeyButton } from "@/components/sign-in-methods";
import { Button } from "@/components/ui/button";
import { PENDING_COOKIE, pendingUserId } from "@/lib/auth/sign-in";

export const dynamic = "force-dynamic";
export const metadata = { title: "Two-factor sign-in" };

export default async function Verify({ searchParams }: PageProps<"/signin/verify">) {
  if (!pendingUserId((await cookies()).get(PENDING_COOKIE)?.value)) redirect("/?error=expired");
  const { error } = await searchParams;
  return (
    <Centered title="One more step" intro="Enter the code from your authenticator app, or a recovery code.">
      {error === "code" && <Alert>That code is not right.</Alert>}
      {error === "slow" && <Alert>Too many tries. Wait a few minutes.</Alert>}
      <form method="post" action="/api/auth/verify" className="space-y-3">
        <label className="block text-sm">Code<input name="code" required autoFocus autoComplete="one-time-code" className={field} /></label>
        <Button type="submit" className="w-full">Continue</Button>
      </form>
      <PasskeyButton />
    </Centered>
  );
}
