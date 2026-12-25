import { redirect } from "next/navigation";

import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { Card, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { auditedRepositories, listAudit, type AuditType } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";
export const generateMetadata = async () => ({ title: (await getT())(msg("Activity")) });

const TYPES: Record<AuditType, string> = {
  run: msg("Run"), commit: msg("Commit"), push: msg("Push"), pull_request: msg("Pull request"),
  ci_repair: msg("CI repair"), schedule: msg("Schedule"), deploy: msg("Deploy"), chat_reply: msg("Chat reply"),
  release: msg("Release"), test_link: msg("Test link"), token: msg("API token"), key: msg("Key"),
  sign: msg("Signing"), stop: msg("Emergency stop"),
};

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export default async function Audit({ searchParams }: PageProps<"/audit">) {
  const tr = await getT();
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const query = await searchParams;
  const type = one(query.type);
  const repository = one(query.repository);
  const [entries, repositories] = await Promise.all([
    listAudit(getDb(), user.id, { type, repository }), auditedRepositories(getDb(), user.id),
  ]);
  const select = "bg-background rounded-md border px-2 py-1.5 text-sm max-w-full";
  return (
    <>
      <AppHeader current="/audit" login={user.login} />
      <Page title={tr("Activity")} intro={tr("Who or what ran, published, deployed or used a key, across your projects.")}>
        <form className="flex flex-wrap items-center gap-2">
          <select name="type" defaultValue={type} aria-label={tr("Kind")} className={select}>
            <option value="">{tr("Everything")}</option>
            {Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
          </select>
          <select name="repository" defaultValue={repository} aria-label={tr("Project")} className={select}>
            <option value="">{tr("All projects")}</option>
            {repositories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <Button type="submit" variant="outline" size="sm"><T k="Show" /></Button>
        </form>
        {entries.length === 0 && <p className="text-muted-foreground"><T k="Nothing yet." /></p>}
        {entries.length > 0 && (
          <Card className="divide-y py-0 sm:py-0">
            {entries.map((entry) => (
              <div key={entry.id} className="py-3 text-sm break-words">
                <p>
                  <span className="font-medium">{tr(TYPES[entry.type])}</span>
                  {entry.repository && <><T k={" in "} />{entry.repository}</>}
                  {entry.actor && <span className="text-muted-foreground"> · {entry.actor}</span>}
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
