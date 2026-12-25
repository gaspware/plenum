"use client";

import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ANDROID_IMAGE, IMAGE_PRESETS, SERVICE_IDS, SERVICES, type ServiceId } from "@/lib/environment/catalog";
import { problem } from "@/lib/ui/problem";

const CUSTOM = "custom";

type Props = {
  projectId: string; image: string | null; services: ServiceId[]; android: boolean;
  /** Null when the project runs on the server, where there is no Docker to offer. */
  docker: boolean | null;
};

export function Environment({ projectId, image, services, android, docker }: Props) {
  const tr = useT();
  const preset = !image || image === ANDROID_IMAGE || IMAGE_PRESETS.some((p) => p.image === image);
  const [choice, setChoice] = useState(preset ? image ?? "" : CUSTOM);
  const [own, setOwn] = useState(preset ? "" : image!);
  const [chosen, setChosen] = useState(services);
  const [withDocker, setWithDocker] = useState(docker ?? false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/projects/${projectId}/environment`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: (choice === CUSTOM ? own.trim() : choice) || null, services: chosen, docker: docker !== null && withDocker }),
    }).catch(() => null);
    if (response?.ok) setMessage(tr("Saved. The next task starts with it."));
    else setError(await problem(response, tr("Could not save. A large image can take a while: try again.")));
    setBusy(false);
  }

  return (
    <Card id="image" className="scroll-mt-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold"><T k="Image and services" /></h2>
      <label className="block">
        <T k="Sandbox image" />
        <select className={field} value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">{tr("Plenum’s default: Node, Python, PHP 8.4, C/C++")}</option>
          {(android || image === ANDROID_IMAGE) && <option value={ANDROID_IMAGE}>{tr("Android apps (APK, AAB, Expo)")}</option>}
          {IMAGE_PRESETS.map((p) => <option key={p.image} value={p.image}>{p.label}</option>)}
          <option value={CUSTOM}>{tr("Another Docker image…")}</option>
        </select>
      </label>
      {choice === CUSTOM && (
        <label className="block">
          <T k="Image name" />
          <input className={field} value={own} maxLength={255} placeholder={tr("ghcr.io/you/dev:latest")} onChange={(e) => setOwn(e.target.value)} />
        </label>
      )}
      <p className="text-muted-foreground">
        <T k="Another image must be Debian or Ubuntu based and contain git. It runs as an ordinary user, without the browser tool. Terminal agents stay in the default image. Changing the image removes what was installed outside the workspace." />
      </p>
      <fieldset className="space-y-1">
        <legend className="font-medium"><T k="Services" /></legend>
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
        <T k="Each task gets its own, empty at first, at the host names <0>postgres</0>, <1>mariadb</1> and <2>redis</2>, with <3>app</3> as user, password and database. Each may use up to 512 MB of memory." c={[<code key="0" />, <code key="1" />, <code key="2" />, <code key="3" />]} />
      </p>
      {docker !== null && (
        <>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4" checked={withDocker} onChange={(e) => setWithDocker(e.target.checked)} />
            <T k="Docker (run containers and Compose)" />
          </label>
          <p className="text-muted-foreground">
            <T k="Runs a privileged Docker container on your computer for each task. Anything the project runs, an agent’s commands included, can take control of that computer: turn it on only for code you trust. Members cannot run tasks while it is on." />
          </p>
        </>
      )}
      <Button type="button" variant="outline" disabled={busy || (choice === CUSTOM && !own.trim())} onClick={() => void save()}>
        {busy ? <T k={"Downloading and saving…"} /> : <T k={"Save"} />}
      </Button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="text-destructive">{tr(error)}</p>}
    </Card>
  );
}
