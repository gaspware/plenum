import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Alert, field } from "@/components/page";
import { Centered } from "@/components/sign-in";
import { PasskeyButton } from "@/components/sign-in-methods";
import { Button } from "@/components/ui/button";
import { PENDING_COOKIE, pendingUserId } from "@/lib/auth/sign-in";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())("Two-factor sign-in") });

export default async function Verify({ searchParams }: PageProps<"/signin/verify">) {
  const tr = await getT();
  if (!pendingUserId((await cookies()).get(PENDING_COOKIE)?.value)) redirect("/?error=expired");
  const { error } = await searchParams;
  return (
    <Centered title={tr("One more step")} intro={tr("Enter the code from your authenticator app, or a recovery code.")}>
      {error === "code" && <Alert><T k="That code is not right." /></Alert>}
      {error === "slow" && <Alert><T k="Too many tries. Wait a few minutes." /></Alert>}
      <form method="post" action="/api/auth/verify" className="space-y-3">
        <label className="block text-sm"><T k="Code" /><input name="code" required autoFocus autoComplete="one-time-code" className={field} /></label>
        <Button type="submit" className="w-full"><T k="Continue" /></Button>
      </form>
      <PasskeyButton />
    </Centered>
  );
}
