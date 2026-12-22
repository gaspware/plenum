"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { deviceState, turnOn, type DeviceState } from "@/lib/alerts/browser";
import { useStored, writeStored } from "@/lib/ui/stored";

const DISMISSED = "plenum:alerts-dismissed";

/** Offered while a run is going, which is when an alert is worth something. */
export function AlertPrompt() {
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
        ? "Alerts are on for this device."
        : "Alerts stay off. You can turn them on in Settings.");
    } catch {
      setResult("Alerts could not be turned on. Try again in Settings.");
    }
  }

  return (
    <div className="bg-card flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
      <p className="grow">Get an alert when this run ends?</p>
      <span className="ml-auto flex gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => writeStored(DISMISSED, true)}>Not now</Button>
        <Button type="button" size="sm" disabled={busy} onClick={enable}>Turn on</Button>
      </span>
    </div>
  );
}
