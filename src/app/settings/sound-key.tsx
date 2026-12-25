import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getSoundKey } from "@/lib/agents/keys";

export async function SoundKey({ userId }: { userId: string }) {
  const tr = await getT();
  const saved = Boolean(await getSoundKey(getDb(), userId));
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold"><T k="Sound effects{a0}" v={{ a0: saved && tr(" (ElevenLabs connected)") }} /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="An <0>ElevenLabs key</0> lets agents and the Assets tab make sounds. Images use your OpenAI or Google key." c={[<a key="0" className="underline" href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer" />]} />
      </p>
      <form method="post" action="/api/settings/sound-key" className="space-y-2">
        <label className="block text-sm">
          <T k="API key" />
          <input type="password" name="key" autoComplete="off" className={field} />
        </label>
        <div className="flex gap-2">
          <Button type="submit"><T k="Save" /></Button>
          {saved && <Button type="submit" variant="outline" name="remove" value="1"><T k="Remove" /></Button>}
        </div>
      </form>
    </Card>
  );
}
