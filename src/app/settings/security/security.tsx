"use client";

import { startRegistration } from "@simplewebauthn/browser";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Alert, Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";

type Props = {
  email: string; hasPassword: boolean; totp: boolean; recoveryLeft: number;
  passkeys: { id: string; name: string; added: string }[];
};

export function Security({ email, hasPassword, totp, recoveryLeft, passkeys }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [current, setCurrent] = useState("");
  const [enrol, setEnrol] = useState<{ secret: string; qr: string }>();
  const [codes, setCodes] = useState<string[]>();

  async function send(action: string, body: object = {}) {
    setError("");
    setNotice("");
    const response = await fetch("/api/account", { method: "POST", body: JSON.stringify({ action, ...body }) });
    if (!response.ok) {
      setError(await response.text());
      return null;
    }
    return response.json();
  }

  const value = (event: FormEvent<HTMLFormElement>, name: string) => {
    event.preventDefault();
    return String(new FormData(event.currentTarget).get(name) ?? "");
  };

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (!(await send("password", { email: data.get("email"), next: data.get("next"), password: current }))) return;
    form.reset();
    setCurrent("");
    setNotice(hasPassword ? "Saved. Other sessions were signed out and API tokens were revoked." : "Saved. Other sessions were signed out.");
    router.refresh();
  }

  async function addPasskey(event: FormEvent<HTMLFormElement>) {
    const name = value(event, "name");
    const options = await send("passkey-options", { password: current });
    if (!options) return;
    try {
      const response = await startRegistration({ optionsJSON: options });
      if (await send("passkey-add", { name, response })) router.refresh();
    } catch {
      setError("No passkey was created.");
    }
  }

  async function startTotp() {
    const result = await send("totp-start", { password: current });
    if (result) setEnrol(result);
  }

  async function confirmTotp(event: FormEvent<HTMLFormElement>) {
    const result = await send("totp-confirm", { code: value(event, "code") });
    if (!result) return;
    setEnrol(undefined);
    setCodes(result.codes);
    router.refresh();
  }

  async function disableTotp(event: FormEvent<HTMLFormElement>) {
    if (!(await send("totp-disable", { code: value(event, "code") }))) return;
    setCodes(undefined);
    router.refresh();
  }

  return (
    <>
      {error && <Alert>{error}</Alert>}
      {notice && <p role="status" className="rounded-md border p-3 text-sm">{notice}</p>}
      {hasPassword && (
        <Card className="text-sm">
          <label className="block">
            Current password, needed for the changes below
            <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" className={field} />
          </label>
        </Card>
      )}
      <Card className="space-y-3 text-sm">
        <h2 className="text-base font-semibold">Email and password</h2>
        <form onSubmit={savePassword} className="space-y-3">
          <label className="block">Email<input type="email" name="email" required defaultValue={email} autoComplete="username" className={field} /></label>
          <label className="block">New password<input type="password" name="next" required minLength={12} autoComplete="new-password" className={field} /></label>
          <Button type="submit">{hasPassword ? "Change" : "Set password"}</Button>
        </form>
      </Card>
      <Card className="space-y-3 text-sm">
        <h2 className="text-base font-semibold">Passkeys</h2>
        <ul className="space-y-2">
          {passkeys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{key.name} <span className="text-muted-foreground">added {key.added}</span></span>
              <Button
                type="button" size="sm" variant="outline"
                onClick={async () => { if (await send("passkey-remove", { id: key.id })) router.refresh(); }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={addPasskey} className="flex flex-wrap items-end gap-2">
          <label className="min-w-48 grow">Name<input name="name" placeholder="Laptop" maxLength={60} className={field} /></label>
          <Button type="submit">Add passkey</Button>
        </form>
      </Card>
      <Card className="space-y-3 text-sm">
        <h2 className="text-base font-semibold">Two-factor codes</h2>
        <p>Asks for a code from an authenticator app after your password or provider sign-in.</p>
        {codes && (
          <div role="status" className="rounded-md border p-3">
            <p>Save these recovery codes now. They are not shown again, and each works once.</p>
            <ul className="mt-2 grid grid-cols-2 gap-1 font-mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        )}
        {totp ? (
          <form onSubmit={disableTotp} className="flex flex-wrap items-end gap-2">
            <p className="text-muted-foreground w-full">On. {recoveryLeft} recovery codes left.</p>
            <label className="min-w-48 grow">Code<input name="code" required autoComplete="one-time-code" className={field} /></label>
            <Button type="submit" variant="outline">Turn off</Button>
          </form>
        ) : enrol ? (
          <form onSubmit={confirmTotp} className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL */}
            <img src={enrol.qr} alt="QR code for your authenticator app" className="size-44 rounded-md" />
            <p>Or enter this key: <code className="break-all">{enrol.secret}</code></p>
            <label className="block">Code from the app<input name="code" required autoComplete="one-time-code" className={field} /></label>
            <Button type="submit">Turn on</Button>
          </form>
        ) : (
          <Button type="button" onClick={startTotp}>Set up</Button>
        )}
      </Card>
    </>
  );
}
