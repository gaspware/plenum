"use client";

import { startRegistration } from "@simplewebauthn/browser";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Alert, Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";

type Props = {
  email: string; hasPassword: boolean; totp: boolean; recoveryLeft: number;
  passkeys: { id: string; name: string; added: string }[];
};

export function Security({ email, hasPassword, totp, recoveryLeft, passkeys }: Props) {
  const tr = useT();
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
    setNotice(hasPassword ? tr("Saved. Other sessions were signed out and API tokens were revoked.") : tr("Saved. Other sessions were signed out."));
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
      setError(tr("No passkey was created."));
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
      {error && <Alert>{tr(error)}</Alert>}
      {notice && <p role="status" className="rounded-md border p-3 text-sm">{notice}</p>}
      {hasPassword && (
        <Card className="text-sm">
          <label className="block">
            <T k="Current password, needed for the changes below" />
            <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" className={field} />
          </label>
        </Card>
      )}
      <Card className="space-y-3 text-sm">
        <h2 className="text-base font-semibold"><T k="Email and password" /></h2>
        <form onSubmit={savePassword} className="space-y-3">
          <label className="block"><T k="Email" /><input type="email" name="email" required defaultValue={email} autoComplete="username" className={field} /></label>
          <label className="block"><T k="New password" /><input type="password" name="next" required minLength={12} autoComplete="new-password" className={field} /></label>
          <Button type="submit">{hasPassword ? <T k={"Change"} /> : <T k={"Set password"} />}</Button>
        </form>
      </Card>
      <Card className="space-y-3 text-sm">
        <h2 className="text-base font-semibold"><T k="Passkeys" /></h2>
        <ul className="space-y-2">
          {passkeys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{key.name} <span className="text-muted-foreground"><T k="added {added}" v={{ added: key.added }} /></span></span>
              <Button
                type="button" size="sm" variant="outline"
                onClick={async () => { if (await send("passkey-remove", { id: key.id })) router.refresh(); }}
              >
                <T k="Remove" />
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={addPasskey} className="flex flex-wrap items-end gap-2">
          <label className="min-w-48 grow"><T k="Name" /><input name="name" placeholder={tr("Laptop")} maxLength={60} className={field} /></label>
          <Button type="submit"><T k="Add passkey" /></Button>
        </form>
      </Card>
      <Card className="space-y-3 text-sm">
        <h2 className="text-base font-semibold"><T k="Two-factor codes" /></h2>
        <p><T k="Asks for a code from an authenticator app after your password or provider sign-in." /></p>
        {codes && (
          <div role="status" className="rounded-md border p-3">
            <p><T k="Save these recovery codes now. They are not shown again, and each works once." /></p>
            <ul className="mt-2 grid grid-cols-2 gap-1 font-mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        )}
        {totp ? (
          <form onSubmit={disableTotp} className="flex flex-wrap items-end gap-2">
            <p className="text-muted-foreground w-full"><T k="On. {recoveryLeft} recovery codes left." v={{ recoveryLeft: recoveryLeft }} /></p>
            <label className="min-w-48 grow"><T k="Code" /><input name="code" required autoComplete="one-time-code" className={field} /></label>
            <Button type="submit" variant="outline"><T k="Turn off" /></Button>
          </form>
        ) : enrol ? (
          <form onSubmit={confirmTotp} className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL */}
            <img src={enrol.qr} alt={tr("QR code for your authenticator app")} className="size-44 rounded-md" />
            <p><T k="Or enter this key: <0>{secret}</0>" v={{ secret: enrol.secret }} c={[<code key="0" className="break-all" />]} /></p>
            <label className="block"><T k="Code from the app" /><input name="code" required autoComplete="one-time-code" className={field} /></label>
            <Button type="submit"><T k="Turn on" /></Button>
          </form>
        ) : (
          <Button type="button" onClick={startTotp}><T k="Set up" /></Button>
        )}
      </Card>
    </>
  );
}
