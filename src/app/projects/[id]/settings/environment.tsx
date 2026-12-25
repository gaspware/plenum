"use client";

import { useState } from "react";

import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ANDROID_IMAGE, IMAGE_PRESETS, SERVICE_IDS, SERVICES, type ServiceId } from "@/lib/environment/catalog";
import { problem } from "@/lib/ui/problem";

const CUSTOM = "custom";

type Props = { projectId: string; image: string | null; services: ServiceId[]; android: boolean };

export function Environment({ projectId, image, services, android }: Props) {
  const preset = !image || image === ANDROID_IMAGE || IMAGE_PRESETS.some((p) => p.image === image);
  const [choice, setChoice] = useState(preset ? image ?? "" : CUSTOM);
  const [own, setOwn] = useState(preset ? "" : image!);
  const [chosen, setChosen] = useState(services);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/projects/${projectId}/environment`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: (choice === CUSTOM ? own.trim() : choice) || null, services: chosen }),
    }).catch(() => null);
    if (response?.ok) setMessage("Saved. The next task starts with it.");
    else setError(await problem(response, "Could not save. A large image can take a while: try again."));
    setBusy(false);
  }

  return (
    <Card id="image" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold">Image and services</h2>
      <label className="block">
        Sandbox image
        <select className={field} value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">Plenum’s default: Node, Python, PHP 8.4, C/C++</option>
          {(android || image === ANDROID_IMAGE) && <option value={ANDROID_IMAGE}>Android apps (APK, AAB, Expo)</option>}
          {IMAGE_PRESETS.map((p) => <option key={p.image} value={p.image}>{p.label}</option>)}
          <option value={CUSTOM}>Another Docker image…</option>
        </select>
      </label>
      {choice === CUSTOM && (
        <label className="block">
          Image name
          <input className={field} value={own} maxLength={255} placeholder="ghcr.io/you/dev:latest" onChange={(e) => setOwn(e.target.value)} />
        </label>
      )}
      <p className="text-muted-foreground">
        Another image must be Debian or Ubuntu based and contain git. It runs as an ordinary user, without the browser tool.
        Terminal agents stay in the default image. Changing the image removes what was installed outside the workspace.
      </p>
      <fieldset className="space-y-1">
        <legend className="font-medium">Services</legend>
        {SERVICE_IDS.map((id) => (
          <label key={id} className="flex items-center gap-2">
            <input
              type="checkbox" className="size-4" checked={chosen.includes(id)}
              onChange={(e) => setChosen(e.target.checked ? [...chosen, id] : chosen.filter((s) => s !== id))}
            />
            {SERVICES[id].label}
          </label>
        ))}
      </fieldset>
      <p className="text-muted-foreground">
        Each task gets its own, empty at first, at the host names <code>postgres</code>, <code>mariadb</code> and <code>redis</code>,
        with <code>app</code> as user, password and database. Each may use up to 512 MB of memory.
      </p>
      <Button type="button" variant="outline" disabled={busy || (choice === CUSTOM && !own.trim())} onClick={() => void save()}>
        {busy ? "Downloading and saving…" : "Save"}
      </Button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </Card>
  );
}
