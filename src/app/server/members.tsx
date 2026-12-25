import { msg } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { T } from "@/lib/i18n/client";
import { Alert, Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { listServerMembers } from "@/lib/members";
import { formatTokens, formatUsd } from "@/lib/usage/format";

type Member = Awaited<ReturnType<typeof listServerMembers>>[number];

const INPUTS = [
  ["monthlyUsd", msg("USD per month"), "any"],
  ["monthlyTokens", msg("Tokens per month"), 1],
  ["maxTasks", msg("Tasks at once"), 1],
] as const;

export async function Members({ members, result }: { members: Member[]; result?: string }) {
  const tr = await getT();
  return (
    <Card className="space-y-2">
      <h2 id="members" className="scroll-mt-4 font-semibold"><T k="Member limits" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Blank means no limit. Budgets cover Plenum’s own agents in the member’s projects. Models without a price count only against tokens, and terminal agents are not counted." />
      </p>
      {result === "saved" && <p role="status" className="rounded-md border p-2 text-sm"><T k="Saved." /></p>}
      {result === "invalid" && <Alert><T k="Enter numbers of zero or more. Tokens and tasks must be whole numbers." /></Alert>}
      {result === "changed" && <Alert><T k="That email changed. Check it and confirm again." /></Alert>}
      {!members.length && <p className="text-muted-foreground text-sm"><T k="No members." /></p>}
      <ul className="divide-y">
        {members.map((member) => (
          <li key={member.id} className="space-y-2 py-3 text-sm">
            <p className="break-words">
              <span className="font-medium">{member.login}</span>
              <span className="text-muted-foreground block text-xs">
                <T k="This month: {a0}, {a1} tokens" v={{ a0: formatUsd(member.usedUsd), a1: formatTokens(member.usedTokens) }} />
              </span>
            </p>
            {member.email && (
              <form method="post" action="/api/members" className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="userId" value={member.id} />
                <input type="hidden" name="email" value={member.email} />
                <span className="min-w-0 break-words">
                  {member.email} <span className="text-muted-foreground">{member.emailVerifiedAt ? <T k={"confirmed"} /> : <T k={"not confirmed"} />}</span>
                </span>
                {!member.emailVerifiedAt && (
                  <Button type="submit" size="sm" variant="outline" name="action" value="confirm-email">
                    <T k="It is theirs, confirm" />
                  </Button>
                )}
              </form>
            )}
            <form method="post" action="/api/members" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="userId" value={member.id} />
              {INPUTS.map(([name, label, step]) => (
                <label key={name} className="min-w-28 flex-1">
                  {tr(label)}
                  <input type="number" name={name} min={0} step={step} placeholder={tr("No limit")} defaultValue={member[name] ?? ""} className={field} />
                </label>
              ))}
              <Button type="submit" size="sm"><T k="Save" /></Button>
            </form>
          </li>
        ))}
      </ul>
    </Card>
  );
}
