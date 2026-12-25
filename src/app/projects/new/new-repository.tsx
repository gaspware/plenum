"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { Owner } from "@/lib/github-app";
import { TEMPLATES } from "@/lib/projects/templates";

import { KindPicker } from "./kind-picker";

export function NewRepository(
  { owners, forge, claude, chat }: { owners: Owner[]; forge: string; claude: boolean; chat?: string },
) {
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
      setError(data.error ?? "Could not create the repository.");
    } catch {
      setError("Lost the connection. Reload to check whether the repository was created.");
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
          Owner
          <select value={login} onChange={(e) => { setLogin(e.target.value); setError(""); }} disabled={creating} className={field}>
            {owners.map((o) => <option key={o.login}>{o.login}</option>)}
          </select>
        </label>
        {owner.canCreate ? (
          <>
            <label className="block text-sm">
              Repository name
              <input
                name="name" required maxLength={100} pattern="[A-Za-z0-9._\-]+"
                title="Letters, numbers, dots, dashes and underscores" autoComplete="off" autoCapitalize="none"
                spellCheck={false} className={field}
              />
            </label>
            <label className="block text-sm">
              Description <span className="text-muted-foreground">(optional)</span>
              <input name="description" maxLength={350} className={field} />
            </label>
            <label className="block text-sm">
              Template
              <select name="template" disabled={creating} className={field}>
                <option value="">None (README only)</option>
                {Object.entries(TEMPLATES).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="private" defaultChecked className="size-4" />
              Private
            </label>
            {claude && <KindPicker />}
            <p className="text-muted-foreground text-sm">Starts with a README. Plenum works on a new branch; template files are added there, uncommitted, for you to review and publish.</p>
            {error && <p role="alert" className="text-destructive text-sm break-words">{error}</p>}
            <Button type="submit" disabled={creating}>{creating ? "Creating…" : "Create repository and project"}</Button>
          </>
        ) : (
          <div className="space-y-3 text-sm">
            <p>Plenum does not have permission to create repositories for {owner.login} yet.</p>
            <ol className="text-muted-foreground list-decimal space-y-1 pl-5">
              <li>In the GitHub App&apos;s settings, under Permissions → Repository permissions, set Repository creation to Read and write.</li>
              <li>Accept the new permission on the <a className="underline" href={owner.settingsUrl} target="_blank" rel="noreferrer">installation for {owner.login}</a>, then reload.</li>
            </ol>
            <p className="text-muted-foreground">
              Or create it on GitHub, add it to the installation, and pick it under Existing repository.
            </p>
            <Button asChild><a href={github} target="_blank" rel="noreferrer">Create on GitHub</a></Button>
          </div>
        )}
      </form>
    </Card>
  );
}
