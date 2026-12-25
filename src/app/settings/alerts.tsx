import { Alert, Card, field } from "@/components/page";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getAlertSettings, listDevices } from "@/lib/alerts";
import { emailConfigured } from "@/lib/alerts/email";
import { CATEGORIES, type Category } from "@/lib/alerts/kinds";

import { DeviceAlerts } from "./device-alerts";

const RESULTS: Record<string, string> = { saved: "Alert settings saved.", removed: "Device removed." };

export async function Alerts({ userId, result }: { userId: string; result?: string }) {
  const [settings, devices] = await Promise.all([getAlertSettings(getDb(), userId), listDevices(getDb(), userId)]);
  const email = emailConfigured();
  return (
    <div id="alerts" className="scroll-mt-4 space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Alerts</h2>
        <p className="text-muted-foreground text-sm">
          Hear about your runs while Plenum is closed. Alerts name the repository, never code, secrets or model output.
        </p>
      </div>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-3 text-sm">{RESULTS[result]}</p>}
      {result === "unconfirmed" && <Alert>Use your own confirmed email. Confirm it under Sign-in and security.</Alert>}
      {result === "email" && <Alert>Enter one email address, or leave the field empty.</Alert>}
      <Card className="space-y-3">
        <h3 className="font-semibold">Devices</h3>
        <DeviceAlerts />
        {devices.length > 0 && (
          <form method="post" action="/api/alerts/settings">
            <ul className="divide-y text-sm">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 grow">
                    {d.device}
                    <span className="text-muted-foreground block text-xs">Added <LocalTime iso={d.createdAt.toISOString()} /></span>
                  </span>
                  <Button type="submit" variant="ghost" size="sm" name="remove" value={d.id} aria-label={`Remove ${d.device}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          </form>
        )}
      </Card>
      <Card>
        <form method="post" action="/api/alerts/settings" className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="mb-2 font-semibold">Alert me when</legend>
            {(Object.keys(CATEGORIES) as Category[]).map((key) => (
              <label key={key} className="flex items-start gap-3 text-sm">
                <input type="checkbox" name={key} defaultChecked={settings[key]} className="mt-0.5 size-4" />
                <span>
                  {CATEGORIES[key].label}
                  <span className="text-muted-foreground block text-xs">{CATEGORIES[key].hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {email ? (
            <label className="block text-sm">
              Also email me at (optional)
              <input type="email" name="email" defaultValue={settings.email ?? ""} placeholder="you@example.com" className={field} />
            </label>
          ) : (
            <p className="text-muted-foreground text-xs">
              Email alerts appear here when the server has <code>SMTP_URL</code> and <code>SMTP_FROM</code> set.
            </p>
          )}
          <Button type="submit">Save alerts</Button>
        </form>
      </Card>
    </div>
  );
}
