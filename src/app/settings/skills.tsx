import { msg } from "@/lib/i18n";
import { browserT } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import { T } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listSkills } from "@/lib/skills";
import { MAX_SKILL, MAX_SKILLS } from "@/lib/skills/rules";

const RESULTS: Record<string, string> = {
  saved: msg("Skill saved."),
  removed: msg("Skill removed."),
  error: browserT("A skill needs front matter with a name and a description, then instructions, and you can keep {MAX_SKILLS}.", { MAX_SKILLS: MAX_SKILLS }),
};

const EXAMPLE = "---\nname: release-notes\ndescription: How to write release notes\n---\nList user-facing changes first.";

export async function Skills({ userId, result }: { userId: string; result?: string }) {
  const tr = await getT();
  const skills = await listSkills(getDb(), userId);
  return (
    <Card className="space-y-3">
      <h2 id="skills" className="font-semibold"><T k="Skills" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Instructions agents load only when a task calls for them. A repository can add its own in .claude/skills or .agents/skills." />
      </p>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-2 text-sm">{tr(RESULTS[result])}</p>}
      {skills.map((skill) => (
        <form key={skill.id} method="post" action="/api/settings/skills" className="flex items-center gap-2 text-sm">
          <span className="min-w-0 grow break-words"><span className="font-mono">{skill.name}</span>: {skill.description}</span>
          <Button type="submit" variant="outline" size="sm" name="remove" value={skill.id}><T k="Remove" /></Button>
        </form>
      ))}
      <form method="post" action="/api/settings/skills" className="space-y-2">
        <label className="block text-sm">
          <T k="SKILL.md (an existing name replaces that skill)" />
          <textarea name="content" required rows={6} maxLength={MAX_SKILL} placeholder={EXAMPLE} className={field} />
        </label>
        <Button type="submit"><T k="Save skill" /></Button>
      </form>
    </Card>
  );
}
