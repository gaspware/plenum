import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listChannels } from "@/lib/chat";
import { FIELDS, KINDS, type Kind } from "@/lib/chat/services";
import { appUrl } from "@/lib/config";

const RESULTS: Record<string, string> = {
  saved: "Saved, and a test message was sent.", removed: "Removed.", invalid: "Fill in every field.",
};

const SETUP: Record<Kind, string> = {
  telegram: "Create a bot with @BotFather, send it a message, and enter your chat ID. Plenum sets up replies itself.",
  slack: "Create a Slack app with the chat:write, channels:history and groups:history bot scopes, install it and invite it to the channel. To answer from Slack, set the address below as the Event Subscriptions request URL and subscribe to message.channels and message.groups.",
  discord: "Create a Discord application with a bot that may post in the channel. To answer from Discord, set the address below as the Interactions Endpoint URL.",
};

export async function Chat({ userId, result }: { userId: string; result?: string }) {
  const channels = await listChannels(getDb(), userId);
  return (
    <div id="chat" className="scroll-mt-4 space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Chat alerts</h2>
        <p className="text-muted-foreground text-sm">
          The alerts chosen above, also in a chat app. Answering one sends your reply to the agent. Only your user ID can answer.
        </p>
      </div>
      {result && <p role="status" className="rounded-md border p-3 text-sm">{RESULTS[result] ?? result}</p>}
      {KINDS.map((kind) => {
        const saved = channels.find((c) => c.kind === kind);
        const names = FIELDS[kind];
        return (
          <Card key={kind}>
            <details>
              <summary className="cursor-pointer font-semibold">{names.label}{saved && " (connected)"}</summary>
              <form method="post" action="/api/settings/chat" className="mt-3 space-y-2">
                <input type="hidden" name="kind" value={kind} />
                <p className="text-muted-foreground text-xs">{SETUP[kind]}</p>
                {saved && kind !== "telegram" && (
                  <p className="text-xs break-all">Callback address: <code>{appUrl(`/api/chat/${saved.id}`).href}</code></p>
                )}
                <label className="block text-sm">
                  {names.token}{saved && " (blank keeps the saved one)"}
                  <input type="password" name="token" autoComplete="off" className={field} />
                </label>
                {names.secret && (
                  <label className="block text-sm">
                    {names.secret}{saved && " (blank keeps the saved one)"}
                    <input type="password" name="secret" autoComplete="off" className={field} />
                  </label>
                )}
                <label className="block text-sm">
                  {names.channel}<input name="channel" defaultValue={saved?.config.channel} required className={field} />
                </label>
                <label className="block text-sm">
                  {names.userId}
                  <input name="userId" defaultValue={saved?.config.userId} required={kind !== "telegram"} className={field} />
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="includeMessage" defaultChecked={saved?.includeMessage ?? true} className="mt-0.5 size-4" />
                  Include the agent&apos;s last message or plan. It leaves your server; secret variables are removed.
                </label>
                <div className="flex gap-2">
                  <Button type="submit">Save</Button>
                  {saved && <Button type="submit" variant="outline" name="remove" value="1" formNoValidate>Remove</Button>}
                </div>
              </form>
            </details>
          </Card>
        );
      })}
    </div>
  );
}
