import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getSoundKey } from "@/lib/agents/keys";

export async function SoundKey({ userId }: { userId: string }) {
  const saved = Boolean(await getSoundKey(getDb(), userId));
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Sound effects{saved && " (ElevenLabs connected)"}</h2>
      <p className="text-muted-foreground text-sm">
        An <a className="underline" href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">ElevenLabs key</a>{" "}
        lets agents and the Assets tab make sounds. Images use your OpenAI or Google key.
      </p>
      <form method="post" action="/api/settings/sound-key" className="space-y-2">
        <label className="block text-sm">
          API key
          <input type="password" name="key" autoComplete="off" className={field} />
        </label>
        <div className="flex gap-2">
          <Button type="submit">Save</Button>
          {saved && <Button type="submit" variant="outline" name="remove" value="1">Remove</Button>}
        </div>
      </form>
    </Card>
  );
}
