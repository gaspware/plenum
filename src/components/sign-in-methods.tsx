"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

export function PasskeyButton() {
  const tr = useT();
  const [error, setError] = useState("");
  async function signIn() {
    setError("");
    try {
      const options = await (await fetch("/api/auth/passkey")).json();
      const response = await fetch("/api/auth/passkey", {
        method: "POST", body: JSON.stringify(await startAuthentication({ optionsJSON: options })),
      });
      if (!response.ok) return setError(await response.text());
      location.assign("/");
    } catch {
      setError(tr("No passkey was used."));
    }
  }
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="lg" className="w-full" onClick={signIn}><T k="Sign in with a passkey" /></Button>
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
    </div>
  );
}
