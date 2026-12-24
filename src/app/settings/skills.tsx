import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listSkills } from "@/lib/skills";
import { MAX_SKILL, MAX_SKILLS } from "@/lib/skills/rules";

const RESULTS: Record<string, string> = {
  saved: "Skill saved.",
  removed: "Skill removed.",
  error: `A skill needs front matter with a name and a description, then instructions, and you can keep ${MAX_SKILLS}.`,
};

const EXAMPLE = "---\nname: release-notes\ndescription: How to write release notes\n---\nList user-facing changes first.";

export async function Skills({ userId, result }: { userId: string; result?: string }) {
  const skills = await listSkills(getDb(), userId);
  return (
    <Card className="space-y-3">
      <h2 id="skills" className="font-semibold">Skills</h2>
      <p className="text-muted-foreground text-sm">
        Instructions agents load only when a task calls for them. A repository can add its own in
        .claude/skills or .agents/skills.
      </p>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-2 text-sm">{RESULTS[result]}</p>}
      {skills.map((skill) => (
        <form key={skill.id} method="post" action="/api/settings/skills" className="flex items-center gap-2 text-sm">
          <span className="min-w-0 grow break-words"><span className="font-mono">{skill.name}</span>: {skill.description}</span>
          <Button type="submit" variant="outline" size="sm" name="remove" value={skill.id}>Remove</Button>
        </form>
      ))}
      <form method="post" action="/api/settings/skills" className="space-y-2">
        <label className="block text-sm">
          SKILL.md (an existing name replaces that skill)
          <textarea name="content" required rows={6} maxLength={MAX_SKILL} placeholder={EXAMPLE} className={field} />
        </label>
        <Button type="submit">Save skill</Button>
      </form>
    </Card>
  );
}
