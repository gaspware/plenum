import Link from "next/link";
import { redirect } from "next/navigation";

import { getDb } from "@/db";
import { listAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

export default async function Audit() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const entries = await listAudit(getDb(), user.id);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-6">
      <header className="flex items-baseline gap-4">
        <h1 className="text-2xl font-semibold">Audit trail</h1>
        <Link className="ml-auto underline" href="/">Projects</Link>
      </header>
      {entries.length === 0 && <p>Nothing yet.</p>}
      <ul className="space-y-1 text-sm">
        {entries.map((entry) => (
          <li key={entry.id} className="break-all">
            <time dateTime={entry.createdAt.toISOString()}>{entry.createdAt.toISOString().slice(0, 19)}Z</time>
            {" · "}{user.login}{" · "}{entry.repository}{" · "}{entry.type.replace("_", " ")}
            {entry.detail && ` · ${entry.detail}`}
          </li>
        ))}
      </ul>
    </main>
  );
}
