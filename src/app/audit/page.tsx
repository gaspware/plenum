import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Card, Page } from "@/components/page";
import { getDb } from "@/db";
import { listAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Activity")) });

export default async function Audit() {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const entries = await listAudit(getDb(), user.id);
  return (
    <>
      <AppHeader current="/audit" login={user.login} />
      <Page title={tr("Activity")} intro={tr("What Plenum has changed in your projects.")}>
        {entries.length === 0 && <p className="text-muted-foreground"><T k="Nothing yet." /></p>}
        {entries.length > 0 && (
          <Card className="divide-y py-0 sm:py-0">
            {entries.map((entry) => (
              <div key={entry.id} className="py-3 text-sm break-words">
                <p>
                  <span className="font-medium capitalize">{entry.type.replace("_", " ")}</span>
                  {<T k={" in "} />}{entry.repository}
                </p>
                {entry.detail && <p className="text-muted-foreground font-mono text-xs break-all">{entry.detail}</p>}
                <LocalTime iso={entry.createdAt.toISOString()} className="text-muted-foreground text-xs" />
              </div>
            ))}
          </Card>
        )}
      </Page>
    </>
  );
}
