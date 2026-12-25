"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { browserT } from "@/lib/i18n";
import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { deviceState, testAlert, turnOff, turnOn, type DeviceState } from "@/lib/alerts/browser";

const STATES: Record<DeviceState, string> = {
  loading: msg("Checking this device…"),
  unsupported: msg("This browser cannot receive alerts. Try a current Chrome, Edge, Firefox or Safari over HTTPS."),
  install: msg("On iPhone and iPad, first add Plenum to your Home Screen (Share, then Add to Home Screen) and open it from there."),
  blocked: msg("Notifications are blocked for this site. Allow them in your browser's site settings, then reload."),
  off: msg("Alerts are off on this device."),
  on: msg("Alerts are on for this device."),
};

function summary({ sent, failed, emailed }: Awaited<ReturnType<typeof testAlert>>) {
  const parts = [];
  if (sent) parts.push(browserT(sent === 1 ? "sent to {sent} device" : "sent to {sent} devices", { sent }));
  if (failed) parts.push(browserT(failed === 1 ? "could not reach {failed} device" : "could not reach {failed} devices", { failed }));
  if (emailed !== null) parts.push(browserT(emailed ? "emailed" : "email failed, check the server's SMTP settings"));
  return parts.length ? browserT("Test alert: {list}.", { list: parts.join(", ") }) : browserT("Nowhere to send it. Turn alerts on first.");
}

export function DeviceAlerts() {
  const tr = useT();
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
      setMessage(error instanceof Error ? error.message : tr("Something went wrong."));
    }
    setBusy(false);
    // The device list is rendered by the server.
    router.refresh();
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-48 grow text-sm">{tr(STATES[state])}</p>
        {state === "off" && (
          <Button type="button" disabled={busy} onClick={() => run(async () => setState(await turnOn()))}>
            <T k="Turn on alerts" />
          </Button>
        )}
        {state === "on" && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => setState(await turnOff()))}>
            <T k="Turn off" />
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => setMessage(summary(await testAlert())))}>
          <T k="Send test" />
        </Button>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
    </div>
  );
}
