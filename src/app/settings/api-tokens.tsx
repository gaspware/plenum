"use client";

import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";

type Token = { id: string; name: string; createdAt: string | Date; lastUsedAt: string | Date | null };

const day = (at: string | Date) => new Date(at).toISOString().slice(0, 10);

export function ApiTokens({ initial, origin }: { initial: Token[]; origin: string }) {
  const tr = useT();
  const [tokens, setTokens] = useState(initial);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string>();
  const [error, setError] = useState<string>();

  async function send(url: string, init: RequestInit) {
    setError(undefined);
    const response = await fetch(url, init).catch(() => null);
    if (!response?.ok) return void setError((await response?.text()) || tr("The request failed."));
    const result = await response.json();
    setTokens(result.tokens);
    setCreated(result.token);
    setName("");
  }

  return (
    <Card className="space-y-3">
      <h2 id="api" className="font-semibold"><T k="API tokens" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="A token lets a script start and follow tasks as you, with everything you may do in your projects." />
      </p>
      <ul className="space-y-2 text-sm">
        {tokens.map((token) => (
          <li key={token.id} className="flex items-center justify-between gap-2">
            <span className="wrap-anywhere">
              {token.name}{" "}
              <span className="text-muted-foreground">{token.lastUsedAt ? tr("used {a0}", { a0: day(token.lastUsedAt) }) : <T k={"never used"} />}</span>
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => void send(`/api/settings/tokens?id=${token.id}`, { method: "DELETE" })}>
              <T k="Delete" />
            </Button>
          </li>
        ))}
      </ul>
      {created && (
        <p role="status" className="rounded-md border p-3 text-sm">
          <T k="Copy it now, it is not shown again: <0>{created}</0>" v={{ created: created }} c={[<code key="0" className="break-all" />]} />
        </p>
      )}
      {error && <p role="alert" className="text-destructive text-sm">{tr(error)}</p>}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send("/api/settings/tokens", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
        }}
      >
        <label className="min-w-48 grow text-sm">
          <T k="Name" />
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} className={field} />
        </label>
        <Button type="submit"><T k="Create token" /></Button>
      </form>
      <details className="text-sm">
        <summary className="cursor-pointer"><T k="How to use it" /></summary>
        <pre className="mt-2 overflow-x-auto text-xs">{tr("# Send: -H \"Authorization: Bearer $TOKEN\"\nGET    {origin}/api/v1/projects\nGET    {origin1}/api/v1/projects/PROJECT/tasks\nPOST   {origin2}/api/v1/projects/PROJECT/tasks       {\"message\": \"...\", \"conversationId\": \"optional\"}\nGET    {origin3}/api/v1/projects/PROJECT/tasks/TASK?after=EVENT\nDELETE {origin4}/api/v1/projects/PROJECT/tasks/TASK  (stops the run)\nPOST   {origin5}/api/v1/projects/PROJECT/files       {\"files\": [{\"path\": \"...\", \"content\": \"base64\"}]}\n\n# Command-line client (Node 22 or newer)\ncurl -O {origin6}/plenum.mjs\nnode plenum.mjs login {origin7}\nnode plenum.mjs help", { origin: origin, origin1: origin, origin2: origin, origin3: origin, origin4: origin, origin5: origin, origin6: origin, origin7: origin })}</pre>
      </details>
    </Card>
  );
}
