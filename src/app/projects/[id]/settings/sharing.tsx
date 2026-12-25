import { T } from "@/lib/i18n/client";
import { getT } from "@/lib/i18n/server";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listMembers, listPeople } from "@/lib/projects/sharing";
import { listShares } from "@/lib/share";

export async function Sharing({ projectId, ownerId }: { projectId: string; ownerId: string }) {
  const tr = await getT();
  const db = getDb();
  const [members, people, shares] = await Promise.all([
    listMembers(db, projectId), listPeople(db, ownerId), listShares(db, projectId),
  ]);
  const others = people.filter((person) => !members.some((m) => m.userId === person.id));
  const name = ({ login, email, emailVerifiedAt }: { login: string; email: string | null; emailVerifiedAt: Date | null }) =>
    (email ? `${login} (${email}${emailVerifiedAt ? "" : tr(", not confirmed")})` : login);
  return (
    <Card className="space-y-3">
      <h2 id="sharing" className="scroll-mt-4 font-semibold"><T k="Sharing" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Viewers read the project’s conversations. Editors also run agents, edit files and use the terminal, so they can read its secrets. Their runs use your model keys and budget. Only you can push, open pull requests and change settings." />
      </p>
      <ul className="space-y-2 text-sm">
        {members.map((member) => (
          <li key={member.userId}>
            <form method="post" action={`/api/projects/${projectId}/members`} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="userId" value={member.userId} />
              <span className="grow wrap-anywhere">{name(member)}: {tr(member.role)}</span>
              <Button type="submit" size="sm" variant="outline" name="role" value={member.role === "editor" ? "viewer" : "editor"}>
                <T k="Make {a0}" v={{ a0: member.role === "editor" ? tr("viewer") : tr("editor") }} />
              </Button>
              <Button type="submit" size="sm" variant="outline" name="remove" value="1"><T k="Remove" /></Button>
            </form>
          </li>
        ))}
      </ul>
      {others.length > 0 ? (
        <form method="post" action={`/api/projects/${projectId}/members`} className="flex flex-wrap items-end gap-2">
          <label className="min-w-48 grow text-sm">
            <T k="Person" />
            <select name="userId" required className={field}>
              {others.map((person) => <option key={person.id} value={person.id}>{name(person)}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <T k="Role" />
            <select name="role" className={field}>
              <option value="viewer">{tr("Viewer")}</option>
              <option value="editor">{tr("Editor")}</option>
            </select>
          </label>
          <Button type="submit"><T k="Share" /></Button>
        </form>
      ) : (
        !members.length && <p className="text-sm"><T k="Nobody else has signed in to this server yet." /></p>
      )}
      {shares.length > 0 && (
        <>
          <h3 className="font-medium"><T k="Public links" /></h3>
          <ul className="space-y-2 text-sm">
            {shares.map((share) => (
              <li key={share.id}>
                <form method="post" action={`/api/projects/${projectId}/share`} className="flex items-center gap-2">
                  <span className="grow wrap-anywhere">{share.title}, {share.createdAt.toISOString().slice(0, 10)}</span>
                  <Button type="submit" size="sm" variant="outline" name="revoke" value={share.id}><T k="Revoke" /></Button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
