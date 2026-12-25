import { T } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getInstructions, listShared, MAX_ACCOUNT_INSTRUCTIONS } from "@/lib/account-rules";

const ACTION = "/api/settings/rules";

export async function SharedRules({ userId, result }: { userId: string; result?: string }) {
  const db = getDb();
  const variables = await listShared(db, userId);
  const instructions = await getInstructions(db, userId);
  return (
    <Card className="space-y-3">
      <h2 id="rules" className="font-semibold"><T k="All your projects" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Instructions and variables every one of your projects gets. A project’s own variable of the same name wins, and shared secrets are left out of projects that others can edit. Skills below apply to all projects too." />
      </p>
      {result && <p role="status" className="rounded-md border p-2 text-sm">{result === "saved" ? <T k={"Saved."} /> : result.slice(0, 200)}</p>}
      <form method="post" action={ACTION} className="space-y-2">
        <label className="block text-sm">
          <T k="Instructions" />
          <textarea
            name="instructions" rows={5} maxLength={MAX_ACCOUNT_INSTRUCTIONS} className={field}
            defaultValue={instructions}
          />
        </label>
        <Button type="submit"><T k="Save instructions" /></Button>
      </form>
      {variables.map((v) => (
        <form key={v.name} method="post" action={ACTION} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 grow font-mono break-all">{v.name}={v.secret ? <T k={"(secret)"} /> : v.value}</span>
          <Button type="submit" variant="outline" size="sm" name="remove" value={v.name}><T k="Remove" /></Button>
        </form>
      ))}
      <form method="post" action={ACTION} className="grid gap-2 text-sm sm:grid-cols-2">
        <label><T k="Variable name" /><input name="name" required className={field} /></label>
        <label><T k="Value" /><input name="value" type="password" autoComplete="off" className={field} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" name="secret" defaultChecked /><T k="Secret" /></label>
        <Button type="submit" variant="outline"><T k="Add variable" /></Button>
      </form>
    </Card>
  );
}
