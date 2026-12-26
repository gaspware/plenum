"use client";

import { useEffect, useState } from "react";

import { T } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

type Host = { host: string; status: string };

/** What the project's containers are waiting to contact. Shown only where the project asks first. */
export function NetworkRequests({ projectId }: { projectId: string }) {
  const [pending, setPending] = useState<string[]>([]);
  const url = `/api/projects/${projectId}/network`;

  useEffect(() => {
    const load = async () => {
      if (document.hidden) return;
      const response = await fetch(url).catch(() => null);
      if (!response?.ok) return;
      const { hosts } = (await response.json()) as { hosts: Host[] };
      setPending(hosts.filter((h) => h.status === "pending").map((h) => h.host));
    };
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [url]);

  async function answer(host: string, allowed: boolean) {
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ host, allowed }),
    }).catch(() => null);
    if (response?.ok) setPending((all) => all.filter((h) => h !== host));
  }

  if (!pending.length) return null;
  return (
    <div role="alert" className="bg-card fixed inset-x-2 bottom-2 z-50 mx-auto max-h-60 max-w-md space-y-2 overflow-auto rounded-lg border p-3 text-sm shadow-lg">
      {pending.map((host) => (
        <div key={host} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-all"><T k="Allow this project to contact <0>{host}</0>?" v={{ host: host }} c={[<b key="0" />]} /></span>
          <Button type="button" size="sm" onClick={() => void answer(host, true)}><T k="Allow" /></Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void answer(host, false)}><T k="Deny" /></Button>
        </div>
      ))}
    </div>
  );
}
