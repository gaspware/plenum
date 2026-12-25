"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Owner } from "@/lib/github-app";
import { TEMPLATES } from "@/lib/projects/templates";

import { KindPicker } from "./kind-picker";

export function NewRepository(
  { owners, forge, claude, chat }: { owners: Owner[]; forge: string; claude: boolean; chat?: string },
) {
  const tr = useT();
  // Starts on an account that works, when there is one.
  const [login, setLogin] = useState((owners.find((o) => o.canCreate) ?? owners[0]).login);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const owner = owners.find((o) => o.login === login)!;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setCreating(true);
    setError("");
    try {
      const response = await fetch("/api/repositories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          forge,
          owner: login,
          name: form.get("name"),
          description: form.get("description"),
          private: form.has("private"),
          template: form.get("template"),
          kind: form.get("kind"),
          chat,
        }),
      });
      const data: { projectId?: string; conversationId?: string; error?: string } = await response.json();
      if (data.projectId) {
        const conversation = data.conversationId ? `?conversation=${data.conversationId}` : "";
        return router.push(`/projects/${data.projectId}${conversation}`);
      }
      setError(data.error ?? tr("Could not create the repository."));
    } catch {
      setError(tr("Lost the connection. Reload to check whether the repository was created."));
    }
    setCreating(false);
  }

  const github = owner.organization
    ? `https://github.com/organizations/${owner.login}/repositories/new`
    : "https://github.com/new";
  return (
    <Card>
      <form onSubmit={create} className="space-y-4">
        <label className="block text-sm">
          <T k="Owner" />
          <select value={login} onChange={(e) => { setLogin(e.target.value); setError(""); }} disabled={creating} className={field}>
            {owners.map((o) => <option key={o.login}>{o.login}</option>)}
          </select>
        </label>
        {owner.canCreate ? (
          <>
            <label className="block text-sm">
              <T k="Repository name" />
              <input
                name="name" required maxLength={100} pattern="[A-Za-z0-9._\-]+"
                title={tr("Letters, numbers, dots, dashes and underscores")} autoComplete="off" autoCapitalize="none"
                spellCheck={false} className={field}
              />
            </label>
            <label className="block text-sm">
              <T k="Description <0>(optional)</0>" c={[<span key="0" className="text-muted-foreground" />]} />
              <input name="description" maxLength={350} className={field} />
            </label>
            <label className="block text-sm">
              <T k="Template" />
              <select name="template" disabled={creating} className={field}>
                <option value="">{tr("None (README only)")}</option>
                {Object.entries(TEMPLATES).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="private" defaultChecked className="size-4" />
              <T k="Private" />
            </label>
            {claude && <KindPicker />}
            <p className="text-muted-foreground text-sm"><T k="Starts with a README. Plenum works on a new branch; template files are added there, uncommitted, for you to review and publish." /></p>
            {error && <p role="alert" className="text-destructive text-sm break-words">{tr(error)}</p>}
            <Button type="submit" disabled={creating}>{creating ? <T k={"Creating…"} /> : <T k={"Create repository and project"} />}</Button>
          </>
        ) : (
          <div className="space-y-3 text-sm">
            <p><T k="Plenum does not have permission to create repositories for {login} yet." v={{ login: owner.login }} /></p>
            <ol className="text-muted-foreground list-decimal space-y-1 pl-5">
              <li><T k="In the GitHub App’s settings, under Permissions → Repository permissions, set Repository creation to Read and write." /></li>
              <li><T k="Accept the new permission on the <0>installation for {login}</0>, then reload." v={{ login: owner.login }} c={[<a key="0" className="underline" href={owner.settingsUrl} target="_blank" rel="noreferrer" />]} /></li>
            </ol>
            <p className="text-muted-foreground">
              <T k="Or create it on GitHub, add it to the installation, and pick it under Existing repository." />
            </p>
            <Button asChild><a href={github} target="_blank" rel="noreferrer"><T k="Create on GitHub" /></a></Button>
          </div>
        )}
      </form>
    </Card>
  );
}
