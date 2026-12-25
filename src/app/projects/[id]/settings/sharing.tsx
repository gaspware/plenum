import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listMembers, listPeople } from "@/lib/projects/sharing";
import { listShares } from "@/lib/share";

export async function Sharing({ projectId, ownerId }: { projectId: string; ownerId: string }) {
  const db = getDb();
  const [members, people, shares] = await Promise.all([
    listMembers(db, projectId), listPeople(db, ownerId), listShares(db, projectId),
  ]);
  const others = people.filter((person) => !members.some((m) => m.userId === person.id));
  const name = ({ login, email, emailVerifiedAt }: { login: string; email: string | null; emailVerifiedAt: Date | null }) =>
    (email ? `${login} (${email}${emailVerifiedAt ? "" : ", not confirmed"})` : login);
  return (
    <Card className="space-y-3">
      <h2 id="sharing" className="scroll-mt-4 font-semibold">Sharing</h2>
      <p className="text-muted-foreground text-sm">
        Viewers read the project&apos;s conversations. Editors also run agents, edit files and use the terminal, so they can read
        its secrets. Their runs use your model keys and budget. Only you can push, open pull requests and change settings.
      </p>
      <ul className="space-y-2 text-sm">
        {members.map((member) => (
          <li key={member.userId}>
            <form method="post" action={`/api/projects/${projectId}/members`} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="userId" value={member.userId} />
              <span className="grow wrap-anywhere">{name(member)}: {member.role}</span>
              <Button type="submit" size="sm" variant="outline" name="role" value={member.role === "editor" ? "viewer" : "editor"}>
                Make {member.role === "editor" ? "viewer" : "editor"}
              </Button>
              <Button type="submit" size="sm" variant="outline" name="remove" value="1">Remove</Button>
            </form>
          </li>
        ))}
      </ul>
      {others.length > 0 ? (
        <form method="post" action={`/api/projects/${projectId}/members`} className="flex flex-wrap items-end gap-2">
          <label className="min-w-48 grow text-sm">
            Person
            <select name="userId" required className={field}>
              {others.map((person) => <option key={person.id} value={person.id}>{name(person)}</option>)}
            </select>
          </label>
          <label className="text-sm">
            Role
            <select name="role" className={field}>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
          </label>
          <Button type="submit">Share</Button>
        </form>
      ) : (
        !members.length && <p className="text-sm">Nobody else has signed in to this server yet.</p>
      )}
      {shares.length > 0 && (
        <>
          <h3 className="font-medium">Public links</h3>
          <ul className="space-y-2 text-sm">
            {shares.map((share) => (
              <li key={share.id}>
                <form method="post" action={`/api/projects/${projectId}/share`} className="flex items-center gap-2">
                  <span className="grow wrap-anywhere">{share.title}, {share.createdAt.toISOString().slice(0, 10)}</span>
                  <Button type="submit" size="sm" variant="outline" name="revoke" value={share.id}>Revoke</Button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
