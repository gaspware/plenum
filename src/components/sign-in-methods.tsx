"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useState } from "react";

import { Button } from "@/components/ui/button";

export function PasskeyButton() {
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
      setError("No passkey was used.");
    }
  }
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="lg" className="w-full" onClick={signIn}>Sign in with a passkey</Button>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    </div>
  );
}
