import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listPrompts } from "@/lib/prompts";
import { MAX_NAME, MAX_PROMPTS, MAX_TEXT } from "@/lib/prompts/rules";

const RESULTS: Record<string, string> = {
  saved: "Prompt saved.",
  removed: "Prompt removed.",
  error: `A prompt needs a name and a text, and you can keep ${MAX_PROMPTS}.`,
};

export async function Prompts({ userId, result }: { userId: string; result?: string }) {
  const prompts = await listPrompts(getDb(), userId);
  return (
    <Card className="space-y-3">
      <h2 id="prompts" className="font-semibold">Saved prompts</h2>
      <p className="text-muted-foreground text-sm">Type / at the start of a message to insert one.</p>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-2 text-sm">{RESULTS[result]}</p>}
      {prompts.map((prompt) => (
        <details key={prompt.id} className="text-sm">
          <summary className="cursor-pointer font-mono">/{prompt.name}</summary>
          <p className="mt-2 break-words whitespace-pre-wrap">{prompt.text}</p>
          <form method="post" action="/api/settings/prompts" className="mt-2">
            <Button type="submit" variant="outline" size="sm" name="remove" value={prompt.id}>Remove</Button>
          </form>
        </details>
      ))}
      <form method="post" action="/api/settings/prompts" className="space-y-2">
        <label className="block text-sm">
          Name (an existing name replaces that prompt)
          <input name="name" required maxLength={MAX_NAME} placeholder="fix-tests" className={field} />
        </label>
        <label className="block text-sm">
          Prompt
          <textarea name="text" required rows={3} maxLength={MAX_TEXT} placeholder="Run the tests and fix what fails." className={field} />
        </label>
        <Button type="submit">Save prompt</Button>
      </form>
    </Card>
  );
}
