"use client";

import { useState } from "react";

import { field } from "@/components/page";
import { PROVIDERS, type Provider, type Slot } from "@/lib/agents/models";
import { isLocalProvider } from "@/lib/local/shared";

/** Provider and model for one agent, offering the models that provider's key can reach. */
export function ModelPicker(props: {
  slot: Slot;
  provider: Provider;
  model: string;
  available: Record<string, string[]>;
}) {
  const [provider, setProvider] = useState(props.provider);
  const [model, setModel] = useState(props.model);
  const models = props.available[provider] ?? [];
  return (
    <>
      <label>
        Provider
        <select
          name={`${props.slot}.provider`} value={provider} className={field}
          onChange={(e) => {
            const next = e.target.value as Provider;
            const offered = props.available[next] ?? [];
            setProvider(next);
            if (offered.length && !offered.includes(model)) setModel(offered[0]);
          }}
        >
          {PROVIDERS.filter((p) => !isLocalProvider(p) || p === provider || props.available[p]?.length).map((p) => <option key={p}>{p}</option>)}
        </select>
      </label>
      <label>
        Model
        {models.length ? (
          <select name={`${props.slot}.model`} value={model} onChange={(e) => setModel(e.target.value)} className={field}>
            {!models.includes(model) && <option value={model}>{model} (not available)</option>}
            {models.map((m) => <option key={m}>{m}</option>)}
          </select>
        ) : (
          <input
            name={`${props.slot}.model`} value={model} onChange={(e) => setModel(e.target.value)}
            required className={field}
          />
        )}
        {(!models.length || !models.includes(model)) && (
          <span className="text-destructive text-xs">
            {models.length ? "Pick an available model." : "No models found for this provider."}
          </span>
        )}
      </label>
    </>
  );
}
