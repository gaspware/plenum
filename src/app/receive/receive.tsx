"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { T } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { dropShared, readShared, setShareTarget, type Shared } from "@/lib/share-target";

export function Receive({ projects }: { projects: { id: string; repository: string }[] }) {
  const router = useRouter();
  const [shared, setShared] = useState<Shared | null>();

  useEffect(() => {
    void readShared().then(setShared, () => setShared(null));
  }, []);

  if (shared === undefined) return <p className="text-muted-foreground text-sm"><T k="Loading…" /></p>;
  if (!shared) {
    return (
      <p className="text-sm">
        <T k="Nothing is waiting. With Plenum installed on your phone, choose Share on a screenshot or link and pick Plenum." />
      </p>
    );
  }

  async function choose(id: string) {
    await setShareTarget(id);
    router.push(`/projects/${id}`);
  }

  return (
    <div className="space-y-4">
      <div className="bg-muted space-y-1 rounded-lg p-3 text-sm">
        {shared.text && <p className="break-words whitespace-pre-wrap">{shared.text}</p>}
        {shared.files.length > 0 && <p className="text-muted-foreground">{shared.files.map((f) => f.name).join(", ")}</p>}
      </div>
      {!projects.length && <p className="text-sm"><T k="You have no project with a chat yet." /></p>}
      <ul className="space-y-2">
        {projects.map((p) => (
          <li key={p.id}>
            <Button type="button" variant="outline" className="h-auto w-full justify-start py-3 break-all whitespace-normal" onClick={() => void choose(p.id)}>
              {p.repository}
            </Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="ghost" size="sm" onClick={() => void dropShared().then(() => setShared(null))}><T k="Discard" /></Button>
    </div>
  );
}
