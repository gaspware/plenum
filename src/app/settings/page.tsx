import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { keySources } from "@/lib/agents/keys";
import { PROVIDERS } from "@/lib/agents/models";
import { getCurrentUser } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

const status = { yours: "Your key is saved", instance: "Using the instance key", none: "No key" };

export default async function AccountSettings() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const sources = await keySources(getDb(), user.id);
  return (
    <main className="mx-auto w-full max-w-xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">Account settings</h1>
      <p>GitHub account: {user.login}</p>
      <h2 className="font-semibold">Model API keys</h2>
      {PROVIDERS.map((provider) => (
        <form key={provider} method="post" action="/api/settings/keys" className="space-y-2">
          <input type="hidden" name="provider" value={provider} />
          <label className="block">
            {provider} <span className="text-muted-foreground text-sm">({status[sources[provider] ?? "none"]})</span>
            <input type="password" name="key" autoComplete="off" className="mt-1 block w-full rounded-md border p-2" />
          </label>
          <div className="flex gap-2">
            <Button type="submit" size="sm">Save</Button>
            {sources[provider] === "yours" && (
              <Button type="submit" size="sm" variant="outline" name="remove" value="1">Remove</Button>
            )}
          </div>
        </form>
      ))}
    </main>
  );
}
