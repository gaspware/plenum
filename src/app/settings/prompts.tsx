import { msg } from "@/lib/i18n";
import { browserT } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listPrompts } from "@/lib/prompts";
import { MAX_NAME, MAX_PROMPTS, MAX_TEXT } from "@/lib/prompts/rules";

const RESULTS: Record<string, string> = {
  saved: msg("Prompt saved."),
  removed: msg("Prompt removed."),
  error: browserT("A prompt needs a name and a text, and you can keep {MAX_PROMPTS}.", { MAX_PROMPTS: MAX_PROMPTS }),
};

export async function Prompts({ userId, result }: { userId: string; result?: string }) {
  const tr = await getT();
  const prompts = await listPrompts(getDb(), userId);
  return (
    <Card className="space-y-3">
      <h2 id="prompts" className="font-semibold"><T k="Saved prompts" /></h2>
      <p className="text-muted-foreground text-sm"><T k="Type / at the start of a message to insert one." /></p>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-2 text-sm">{tr(RESULTS[result])}</p>}
      {prompts.map((prompt) => (
        <details key={prompt.id} className="text-sm">
          <summary className="cursor-pointer font-mono">/{prompt.name}</summary>
          <p className="mt-2 break-words whitespace-pre-wrap">{prompt.text}</p>
          <form method="post" action="/api/settings/prompts" className="mt-2">
            <Button type="submit" variant="outline" size="sm" name="remove" value={prompt.id}><T k="Remove" /></Button>
          </form>
        </details>
      ))}
      <form method="post" action="/api/settings/prompts" className="space-y-2">
        <label className="block text-sm">
          <T k="Name (an existing name replaces that prompt)" />
          <input name="name" required maxLength={MAX_NAME} placeholder={tr("fix-tests")} className={field} />
        </label>
        <label className="block text-sm">
          <T k="Prompt" />
          <textarea name="text" required rows={3} maxLength={MAX_TEXT} placeholder={tr("Run the tests and fix what fails.")} className={field} />
        </label>
        <Button type="submit"><T k="Save prompt" /></Button>
      </form>
    </Card>
  );
}
