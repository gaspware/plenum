import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { Card, Page } from "@/components/page";
import { getDb } from "@/db";
import { listAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

export default async function Audit() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const entries = await listAudit(getDb(), user.id);
  return (
    <>
      <AppHeader current="/audit" login={user.login} />
      <Page title="Activity" intro="What Plenum has changed in your projects.">
        {entries.length === 0 && <p className="text-muted-foreground">Nothing yet.</p>}
        {entries.length > 0 && (
          <Card className="divide-y py-0 sm:py-0">
            {entries.map((entry) => (
              <div key={entry.id} className="py-3 text-sm break-words">
                <p>
                  <span className="font-medium capitalize">{entry.type.replace("_", " ")}</span>
                  {" in "}{entry.repository}
                </p>
                {entry.detail && <p className="text-muted-foreground font-mono text-xs break-all">{entry.detail}</p>}
                <time dateTime={entry.createdAt.toISOString()} className="text-muted-foreground text-xs">
                  {entry.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC
                </time>
              </div>
            ))}
          </Card>
        )}
      </Page>
    </>
  );
}
