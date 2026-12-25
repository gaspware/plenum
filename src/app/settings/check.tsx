"use client";

import { useState } from "react";

import { Card } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { KeyCheck, KeyProblem } from "@/lib/agents/check";
import { PROBLEMS, PROVIDER_INFO } from "@/lib/agents/providers";
import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { AGENTS } from "@/lib/terminal/agents";
import type { AgentCheck } from "@/sandbox/check";

const KEY_PROBLEMS: Record<KeyProblem, string> = {
  ...PROBLEMS,
  "no-credit": msg("The account is out of credit."),
  limited: msg("The provider is limiting requests. Try again later."),
  failed: msg("The key is accepted, but a test request failed."),
};

export function ProviderCheck() {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ keys: KeyCheck[]; agents: AgentCheck[] }>();

  async function run() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/settings/check", { method: "POST" });
      if (response.ok) setResult(await response.json());
      else setError(tr(await response.text()));
    } catch {
      setError(tr("The check did not finish. Try again."));
    }
    setBusy(false);
  }

  const agentText = ({ works, version, signedIn }: AgentCheck) => {
    if (!works) return tr("Does not start. Rebuild the sandbox image.");
    const login = signedIn === undefined ? tr("Sign-in is not checked.") : signedIn ? tr("Signed in.") : tr("Not signed in.");
    return `${version} · ${login}`;
  };
  const row = (name: string, good: boolean, text: string, detail?: string) => (
    <li key={name} className="text-sm break-words">
      <span aria-hidden className={good ? "text-foreground" : "text-destructive"}>{good ? "✓ " : "✗ "}</span>
      <span className="font-medium">{name}</span>: {text}
      {detail && <span className="text-muted-foreground block text-xs">{detail}</span>}
    </li>
  );

  return (
    <Card className="space-y-3">
      <h2 className="font-semibold"><T k="Check keys and terminal agents" /></h2>
      <p className="text-muted-foreground text-sm">
        <T k="Sends one tiny request with each key and starts each terminal agent. It costs a fraction of a cent." />
      </p>
      <Button type="button" variant="outline" disabled={busy} onClick={run}>
        {busy ? tr("Checking…") : tr("Run check")}
      </Button>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      {result && (
        <ul role="status" className="space-y-1">
          {result.keys.map((key) => row(
            tr(PROVIDER_INFO[key.provider].label), !key.problem,
            key.problem ? tr(KEY_PROBLEMS[key.problem]) : tr("Works ({model}).", { model: key.model! }), key.detail,
          ))}
          {result.agents.map((agent) => row(AGENTS[agent.agent].name, agent.works && agent.signedIn !== false, agentText(agent)))}
          {!result.keys.length && !result.agents.length && <li className="text-sm"><T k="No keys or terminal agents to check." /></li>}
        </ul>
      )}
    </Card>
  );
}
