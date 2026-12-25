"use client";

/** The release helper: version, notes, then tag and publish after a confirmation. */
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import type { ReleasePlan } from "@/lib/release";

import { useForgeName } from "./forge";
import { useHub, type Props } from "./hub";

const field = "bg-background w-full rounded-md border p-2 text-sm";

export function Releases(props: Props) {
  const forge = useForgeName();
  const { get, post, busy, status } = useHub(props);
  const [plan, setPlan] = useState<ReleasePlan>();
  const [version, setVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [updateFiles, setUpdateFiles] = useState(true);
  const [prerelease, setPrerelease] = useState(false);
  const [published, setPublished] = useState<{ url: string; tag: string }>();

  const load = useCallback(async (branch = "") => {
    const found = await get<ReleasePlan>({ view: "release", branch });
    if (!found) return;
    setPlan(found);
    setVersion(found.versions[found.suggested]);
    setNotes(found.notes);
  }, [get]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch
    void load();
  }, [load]);

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!plan) return;
    const tag = `${plan.prefix}${version}`;
    const files = updateFiles ? `commit the changelog and version number to ${plan.branch}, ` : "";
    if (!window.confirm(`This will ${files}create the tag ${tag} and publish the release on ${forge}. It may start your release workflows. Continue?`)) return;
    const made = await post<{ url: string }>({
      action: "release", confirmed: true, branch: plan.branch, head: plan.head, version, tag, body: notes, updateFiles, prerelease,
    });
    if (made) {
      setPublished({ url: made.url, tag });
      await load(plan.branch);
    }
  }

  if (!plan) return <>{status || <p className="text-muted-foreground text-sm">Loading…</p>}</>;
  return (
    <form onSubmit={publish} className="space-y-3 text-sm">
      {published && (
        <p role="status">
          Published <a className="underline" href={published.url} target="_blank" rel="noreferrer">{published.tag}</a>.
        </p>
      )}
      <p className="text-muted-foreground">
        {plan.last ? `${plan.commits} commits since ${plan.last}.` : "No version has been tagged yet."}
      </p>
      <label className="block">
        Branch
        <input
          key={plan.branch} defaultValue={plan.branch} className={field}
          onBlur={(e) => e.target.value.trim() !== plan.branch && void load(e.target.value.trim())}
        />
      </label>
      <label className="block">
        Version
        <input value={version} onChange={(e) => setVersion(e.target.value.trim())} required className={field} />
      </label>
      <div className="flex gap-2">
        {(["patch", "minor", "major"] as const).map((part) => (
          <Button key={part} type="button" size="sm" variant="outline" onClick={() => setVersion(plan.versions[part])}>
            {part} {plan.versions[part]}
          </Button>
        ))}
      </div>
      <label className="block">
        Release notes
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={10} required className={field} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={updateFiles} onChange={(e) => setUpdateFiles(e.target.checked)} />
        Commit CHANGELOG.md and the version number (package.json, VERSION) first
      </label>
      {forge !== "GitLab" && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={prerelease} onChange={(e) => setPrerelease(e.target.checked)} />
          Pre-release
        </label>
      )}
      {status}
      <Button type="submit" disabled={busy}>{busy ? "Publishing…" : `Publish ${plan.prefix}${version}`}</Button>
    </form>
  );
}
