import { Alert, Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { listServerMembers } from "@/lib/members";
import { formatTokens, formatUsd } from "@/lib/usage/format";

type Member = Awaited<ReturnType<typeof listServerMembers>>[number];

const INPUTS = [
  ["monthlyUsd", "USD per month", "any"],
  ["monthlyTokens", "Tokens per month", 1],
  ["maxTasks", "Tasks at once", 1],
] as const;

export function Members({ members, result }: { members: Member[]; result?: string }) {
  return (
    <Card className="space-y-2">
      <h2 id="members" className="scroll-mt-4 font-semibold">Member limits</h2>
      <p className="text-muted-foreground text-sm">
        Blank means no limit. Budgets cover Plenum&apos;s own agents in the member&apos;s projects. Models without a price count
        only against tokens, and terminal agents are not counted.
      </p>
      {result === "saved" && <p role="status" className="rounded-md border p-2 text-sm">Saved.</p>}
      {result === "invalid" && <Alert>Enter numbers of zero or more. Tokens and tasks must be whole numbers.</Alert>}
      {result === "changed" && <Alert>That email changed. Check it and confirm again.</Alert>}
      {!members.length && <p className="text-muted-foreground text-sm">No members.</p>}
      <ul className="divide-y">
        {members.map((member) => (
          <li key={member.id} className="space-y-2 py-3 text-sm">
            <p className="break-words">
              <span className="font-medium">{member.login}</span>
              <span className="text-muted-foreground block text-xs">
                This month: {formatUsd(member.usedUsd)}, {formatTokens(member.usedTokens)} tokens
              </span>
            </p>
            {member.email && (
              <form method="post" action="/api/members" className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="userId" value={member.id} />
                <input type="hidden" name="email" value={member.email} />
                <span className="min-w-0 break-words">
                  {member.email} <span className="text-muted-foreground">{member.emailVerifiedAt ? "confirmed" : "not confirmed"}</span>
                </span>
                {!member.emailVerifiedAt && (
                  <Button type="submit" size="sm" variant="outline" name="action" value="confirm-email">
                    It is theirs, confirm
                  </Button>
                )}
              </form>
            )}
            <form method="post" action="/api/members" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="userId" value={member.id} />
              {INPUTS.map(([name, label, step]) => (
                <label key={name} className="min-w-28 flex-1">
                  {label}
                  <input type="number" name={name} min={0} step={step} placeholder="No limit" defaultValue={member[name] ?? ""} className={field} />
                </label>
              ))}
              <Button type="submit" size="sm">Save</Button>
            </form>
          </li>
        ))}
      </ul>
    </Card>
  );
}
