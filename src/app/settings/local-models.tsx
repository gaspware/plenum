"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { findLocalModels } from "@/components/local-relay";
import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import { PROVIDER_INFO } from "@/lib/agents/providers";
import { LOCAL_PROVIDERS, LOCAL_SETTING, type LocalModelList } from "@/lib/local/shared";

const subscribe = (change: () => void) => {
  window.addEventListener(LOCAL_SETTING, change);
  return () => window.removeEventListener(LOCAL_SETTING, change);
};

export function LocalModels() {
  const on = useSyncExternalStore(subscribe, () => localStorage.getItem(LOCAL_SETTING) === "on", () => false);
  const [found, setFound] = useState<LocalModelList | null>(null);
  const [checks, setChecks] = useState(0);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    if (!on) return;
    let stale = false;
    void findLocalModels().then((models) => {
      if (stale) return;
      setOrigin(location.origin);
      setFound(models);
    });
    return () => void (stale = true);
  }, [on, checks]);

  const toggle = () => {
    if (on) localStorage.removeItem(LOCAL_SETTING);
    else localStorage.setItem(LOCAL_SETTING, "on");
    setFound(null);
    window.dispatchEvent(new Event(LOCAL_SETTING));
  };
  const names = LOCAL_PROVIDERS.filter((p) => found?.[p]);

  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Models on this PC</h2>
      <p className="text-muted-foreground text-sm">
        Use Ollama or LM Studio running on this computer. Keep a Plenum page open here: runs pause while it is closed, and
        scheduled tasks and runs started from GitHub need it open. Agents need a model that can call tools.
      </p>
      {on && (
        <p role="status" className="text-sm">
          {!found ? "Looking…"
            : names.length ? `Found ${names.map((p) => `${PROVIDER_INFO[p].label} (${found[p]!.length})`).join(", ")}. ` +
              "Pick a model in project settings."
            : "Nothing found. Start the model server, allow this site as below, and accept the browser’s request to reach your local network."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={on ? "outline" : "default"} onClick={toggle}>
          {on ? "Stop using them" : "Look for local models"}
        </Button>
        {on && <Button type="button" variant="outline" onClick={() => setChecks(checks + 1)}>Look again</Button>}
      </div>
      {on && found && (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Ollama: set <code className="break-all">OLLAMA_ORIGINS={origin}</code> and restart it.</li>
          <li>Ollama: also set <code>OLLAMA_CONTEXT_LENGTH=32000</code> or more, or long tasks are cut off.</li>
          <li>LM Studio: turn on CORS in the server settings, and load models with a long context.</li>
        </ul>
      )}
    </Card>
  );
}
