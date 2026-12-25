import { T } from "@/lib/i18n/client";
import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listForgeAccounts } from "@/lib/forges/accounts";
import { configuredForges, FORGE_NAMES, isOtherForge } from "@/lib/forges/config";

type Result = string | string[] | undefined;

/** The GitLab and Gitea accounts a user can connect. Nothing when the server has neither set up. */
export async function Forges({ userId, connected, failed }: { userId: string; connected: Result; failed: Result }) {
  const forges = configuredForges();
  if (forges.length === 0) return null;
  const accounts = await listForgeAccounts(getDb(), userId);
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold"><T k="Connected accounts" /></h2>
      {isOtherForge(connected) && <p role="status" className="text-sm"><T k="{a0} is connected." v={{ a0: FORGE_NAMES[connected] }} /></p>}
      {isOtherForge(failed) && (
        <p role="alert" className="text-destructive text-sm">
          <T k="Could not connect {a0}. The account may already be connected to another Plenum user." v={{ a0: FORGE_NAMES[failed] }} />
        </p>
      )}
      {forges.map((forge) => {
        const account = accounts.find((a) => a.forge === forge);
        return (
          <div key={forge} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="grow">
              <span className="font-medium">{FORGE_NAMES[forge]}</span>
              <span className="text-muted-foreground"> {account ? account.login : <T k={"Not connected"} />}</span>
            </span>
            {account ? (
              <form method="post" action={`/api/forges/${forge}/disconnect`}>
                <Button type="submit" variant="outline" size="sm"><T k="Disconnect" /></Button>
              </form>
            ) : (
              // A plain link: the route redirects to another site.
              <Button asChild size="sm"><a href={`/api/forges/${forge}/connect`}><T k="Connect" /></a></Button>
            )}
          </div>
        );
      })}
    </Card>
  );
}
