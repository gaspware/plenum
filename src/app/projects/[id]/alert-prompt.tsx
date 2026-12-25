"use client";

import { useEffect, useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { deviceState, turnOn, type DeviceState } from "@/lib/alerts/browser";
import { useStored, writeStored } from "@/lib/ui/stored";

const DISMISSED = "plenum:alerts-dismissed";

/** Offered while a run is going, which is when an alert is worth something. */
export function AlertPrompt() {
  const tr = useT();
  const dismissed = useStored(DISMISSED, false);
  const [state, setState] = useState<DeviceState>("loading");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void deviceState().then(setState, () => {});
  }, []);

  if (result) return <p role="status" className="text-muted-foreground text-sm">{result}</p>;
  if (dismissed || state !== "off") return null;

  async function enable() {
    setBusy(true);
    try {
      setResult((await turnOn()) === "on"
        ? tr("Alerts are on for this device.")
        : tr("Alerts stay off. You can turn them on in Settings."));
    } catch {
      setResult(tr("Alerts could not be turned on. Try again in Settings."));
    }
  }

  return (
    <div className="bg-card flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
      <p className="grow"><T k="Get an alert when this run ends?" /></p>
      <span className="ml-auto flex gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => writeStored(DISMISSED, true)}><T k="Not now" /></Button>
        <Button type="button" size="sm" disabled={busy} onClick={enable}><T k="Turn on" /></Button>
      </span>
    </div>
  );
}
