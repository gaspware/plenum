"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";

type Props = { email: string; confirmed: boolean; canSend: boolean; token?: string };

export function EmailStatus({ email, confirmed, canSend, token }: Props) {
  const tr = useT();
  const router = useRouter();
  const [message, setMessage] = useState("");

  async function send(body: object, done: string) {
    const response = await fetch("/api/account", { method: "POST", body: JSON.stringify(body) });
    setMessage(response.ok ? done : await response.text());
    if (response.ok) router.refresh();
  }

  return (
    <Card className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-words">
          <span className="font-medium">{email}</span>{" "}
          <span className="text-muted-foreground">{confirmed ? <T k={"Confirmed"} /> : <T k={"Not confirmed"} />}</span>
        </span>
        {!confirmed && token && (
          <Button type="button" size="sm" onClick={() => send({ action: "email-confirm", token }, tr("Confirmed."))}>
            <T k="Confirm this email" />
          </Button>
        )}
        {!confirmed && !token && canSend && (
          <Button type="button" size="sm" variant="outline" onClick={() => send({ action: "email-send" }, tr("Sent. Check your inbox."))}>
            <T k="Send confirmation email" />
          </Button>
        )}
      </div>
      {!confirmed && !canSend && <p className="text-muted-foreground"><T k="This server sends no email. Its owner can confirm it." /></p>}
      {message && <p role="status">{message}</p>}
    </Card>
  );
}
