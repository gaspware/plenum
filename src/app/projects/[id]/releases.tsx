"use client";

/** The release helper: version, notes, then tag and publish after a confirmation. */
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import type { ReleasePlan } from "@/lib/release";
import { scoped } from "@/lib/ui/scope";

import { useForgeName } from "./forge";
import { useHub, type Props } from "./hub";
import { Packages, useBuiltFiles } from "./packages";

const field = "bg-background w-full rounded-md border p-2 text-sm";

export function Releases(props: Props) {
  const tr = useT();
  const files = useBuiltFiles(scoped(`/api/projects/${props.projectId}/outputs`, props.scope));
  const [assets, setAssets] = useState<string[]>([]);
  const forge = useForgeName();
  const { get, post, busy, status } = useHub(props);
  const [plan, setPlan] = useState<ReleasePlan>();
  const [version, setVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [updateFiles, setUpdateFiles] = useState(true);
  const [prerelease, setPrerelease] = useState(false);
  const [published, setPublished] = useState<{ url: string; tag: string; failed: string[] }>();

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
    const attached = assets.length ? ` with ${assets.length} attached file(s)` : "";
    const commit = updateFiles ? `commit the changelog and version number to ${plan.branch}, ` : "";
    if (!window.confirm(tr("This will {commit}create the tag {tag} and publish the release{attached} on {forge}. It may start your release workflows. Continue?", { commit: commit, tag: tag, attached: attached, forge: forge }))) return;
    const made = await post<{ url: string; failed: string[] }>({
      action: "release", confirmed: true, branch: plan.branch, head: plan.head, version, tag, body: notes, updateFiles, prerelease,
      assets,
    });
    if (made) {
      setPublished({ url: made.url, tag, failed: made.failed });
      await load(plan.branch);
    }
  }

  const packages = <Packages {...props} files={files} />;
  if (!plan) return <>{status || <p className="text-muted-foreground text-sm"><T k="Loading…" /></p>}{packages}</>;
  return (
    <div className="space-y-6">
    <form onSubmit={publish} className="space-y-3 text-sm">
      {published && (
        <p role="status">
          <T k="Published <0>{tag}</0>.{a1}" v={{ tag: published.tag, a1: published.failed.length > 0 && tr(" Could not attach {a0}; add them on {forge}.", { a0: published.failed.join(", "), forge: forge }) }} c={[<a key="0" className="underline" href={published.url} target="_blank" rel="noreferrer" />]} />
        </p>
      )}
      <p className="text-muted-foreground">
        {plan.last ? tr("{commits} commits since {last}.", { commits: plan.commits, last: plan.last }) : <T k={"No version has been tagged yet."} />}
      </p>
      <label className="block">
        <T k="Branch" />
        <input
          key={plan.branch} defaultValue={plan.branch} className={field}
          onBlur={(e) => e.target.value.trim() !== plan.branch && void load(e.target.value.trim())}
        />
      </label>
      <label className="block">
        <T k="Version" />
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
        <T k="Release notes" />
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={10} required className={field} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={updateFiles} onChange={(e) => setUpdateFiles(e.target.checked)} />
        <T k="Commit CHANGELOG.md and the version number (package.json, VERSION) first" />
      </label>
      {forge !== "GitLab" && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={prerelease} onChange={(e) => setPrerelease(e.target.checked)} />
          <T k="Pre-release" />
        </label>
      )}
      {files.length > 0 && (
        <fieldset className="max-h-40 overflow-y-auto">
          <legend><T k="Attach built files" /></legend>
          {files.map((path) => (
            <label key={path} className="flex items-center gap-2 break-all">
              <input
                type="checkbox" checked={assets.includes(path)}
                onChange={(e) => setAssets(e.target.checked ? [...assets, path] : assets.filter((a) => a !== path))}
              />
              {path}
            </label>
          ))}
        </fieldset>
      )}
      {status}
      <Button type="submit" disabled={busy}>{busy ? <T k={"Publishing…"} /> : tr("Publish {prefix}{version}", { prefix: plan.prefix, version: version })}</Button>
    </form>
      {packages}
    </div>
  );
}
