import { msg } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Alert, Card, field } from "@/components/page";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getAlertSettings, listDevices } from "@/lib/alerts";
import { emailConfigured } from "@/lib/alerts/email";
import { CATEGORIES, type Category } from "@/lib/alerts/kinds";

import { DeviceAlerts } from "./device-alerts";
import { SummaryTime } from "./summary-time";

const RESULTS: Record<string, string> = { saved: msg("Alert settings saved."), removed: msg("Device removed.") };

export async function Alerts({ userId, result }: { userId: string; result?: string }) {
  const tr = await getT();
  const [settings, devices] = await Promise.all([getAlertSettings(getDb(), userId), listDevices(getDb(), userId)]);
  const email = emailConfigured();
  return (
    <div id="alerts" className="scroll-mt-4 space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold"><T k="Alerts" /></h2>
        <p className="text-muted-foreground text-sm">
          <T k="Hear about your runs while Plenum is closed. Alerts name the repository, never code, secrets or model output." />
        </p>
      </div>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-3 text-sm">{tr(RESULTS[result])}</p>}
      {result === "unconfirmed" && <Alert><T k="Use your own confirmed email. Confirm it under Sign-in and security." /></Alert>}
      {result === "email" && <Alert><T k="Enter one email address, or leave the field empty." /></Alert>}
      <Card className="space-y-3">
        <h3 className="font-semibold"><T k="Devices" /></h3>
        <DeviceAlerts />
        {devices.length > 0 && (
          <form method="post" action="/api/alerts/settings">
            <ul className="divide-y text-sm">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 grow">
                    {d.device}
                    <span className="text-muted-foreground block text-xs"><T k="Added" />{" "}<LocalTime iso={d.createdAt.toISOString()} /></span>
                  </span>
                  <Button type="submit" variant="ghost" size="sm" name="remove" value={d.id} aria-label={tr("Remove {device}", { device: d.device })}>
                    <T k="Remove" />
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
            <legend className="mb-2 font-semibold"><T k="Alert me when" /></legend>
            {(Object.keys(CATEGORIES) as Category[]).map((key) => (
              <label key={key} className="flex items-start gap-3 text-sm">
                <input type="checkbox" name={key} defaultChecked={settings[key]} className="mt-0.5 size-4" />
                <span>
                  {tr(CATEGORIES[key].label)}
                  <span className="text-muted-foreground block text-xs">{tr(CATEGORIES[key].hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <SummaryTime time={settings.summaryTime} timeZone={settings.summaryTimeZone} />
          {email ? (
            <label className="block text-sm">
              <T k="Also email me at (optional)" />
              <input type="email" name="email" defaultValue={settings.email ?? ""} placeholder={tr("you@example.com")} className={field} />
            </label>
          ) : (
            <p className="text-muted-foreground text-xs">
              <T k="Email alerts appear here when the server has <0>SMTP_URL</0> and <1>SMTP_FROM</1> set." c={[<code key="0" />, <code key="1" />]} />
            </p>
          )}
          <Button type="submit"><T k="Save alerts" /></Button>
        </form>
      </Card>
    </div>
  );
}
