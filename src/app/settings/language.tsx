import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { LOCALES } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";

export async function Language({ chosen }: { chosen: string | null }) {
  const tr = await getT();
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">{tr("Language")}</h2>
      <p className="text-muted-foreground text-sm">{tr("Agents answer in the language you write to them.")}</p>
      <form method="post" action="/api/settings/language" className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 grow text-sm">
          {tr("Interface language")}
          <select name="locale" defaultValue={chosen ?? ""} className={field}>
            <option value="">{tr("Same as the browser")}</option>
            {Object.entries(LOCALES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <Button type="submit">{tr("Save")}</Button>
      </form>
    </Card>
  );
}
