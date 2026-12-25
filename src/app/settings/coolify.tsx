import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getConnection } from "@/lib/deploy/coolify";

const RESULTS: Record<string, string> = {
  saved: "Coolify connected.", removed: "Coolify disconnected.", invalid: "Enter the address and an API token.",
};

export async function Coolify({ userId, result }: { userId: string; result?: string }) {
  const connection = await getConnection(getDb(), userId);
  return (
    <Card className="scroll-mt-4 space-y-3">
      <h2 id="coolify" className="font-semibold">Coolify{connection && " (connected)"}</h2>
      <p className="text-muted-foreground text-sm">
        Deploy from a project&apos;s settings. Create an API token in Coolify with the read, read:sensitive (for
        deployment logs) and deploy permissions, and turn the API on.
      </p>
      {result && <p role="status" className="rounded-md border p-3 text-sm">{RESULTS[result] ?? result}</p>}
      <form method="post" action="/api/settings/coolify" className="space-y-2">
        <label className="block text-sm">
          Address
          <input type="url" name="url" defaultValue={connection?.url} placeholder="https://coolify.example.com" required className={field} />
        </label>
        <label className="block text-sm">
          API token{connection && " (blank keeps the saved one)"}
          <input type="password" name="token" autoComplete="off" className={field} />
        </label>
        <div className="flex gap-2">
          <Button type="submit">Save</Button>
          {connection && <Button type="submit" variant="outline" name="remove" value="1" formNoValidate>Remove</Button>}
        </div>
      </form>
    </Card>
  );
}
