"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { deviceState, testAlert, turnOff, turnOn, type DeviceState } from "@/lib/alerts/browser";

const STATES: Record<DeviceState, string> = {
  loading: "Checking this device…",
  unsupported: "This browser cannot receive alerts. Try a current Chrome, Edge, Firefox or Safari over HTTPS.",
  install: "On iPhone and iPad, first add Plenum to your Home Screen (Share, then Add to Home Screen) and open it from there.",
  blocked: "Notifications are blocked for this site. Allow them in your browser's site settings, then reload.",
  off: "Alerts are off on this device.",
  on: "Alerts are on for this device.",
};

function summary({ sent, failed, emailed }: Awaited<ReturnType<typeof testAlert>>) {
  const parts = [];
  if (sent) parts.push(`sent to ${sent} ${sent === 1 ? "device" : "devices"}`);
  if (failed) parts.push(`could not reach ${failed} ${failed === 1 ? "device" : "devices"}`);
  if (emailed !== null) parts.push(emailed ? "emailed" : "email failed, check the server's SMTP settings");
  return parts.length ? `Test alert: ${parts.join(", ")}.` : "Nowhere to send it. Turn alerts on first.";
}

export function DeviceAlerts() {
  const router = useRouter();
  const [state, setState] = useState<DeviceState>("loading");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void deviceState().then(setState, () => setState("off"));
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Something went wrong.");
    }
    setBusy(false);
    // The device list is rendered by the server.
    router.refresh();
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-48 grow text-sm">{STATES[state]}</p>
        {state === "off" && (
          <Button type="button" disabled={busy} onClick={() => run(async () => setState(await turnOn()))}>
            Turn on alerts
          </Button>
        )}
        {state === "on" && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => setState(await turnOff()))}>
            Turn off
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => setMessage(summary(await testAlert())))}>
          Send test
        </Button>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
    </div>
  );
}
