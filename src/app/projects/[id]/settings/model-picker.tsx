"use client";

import { useState } from "react";

import { T, useT } from "@/lib/i18n/client";
import { field } from "@/components/page";
import { modelOptions, PROVIDERS, SUGGESTED_MODELS, type Effort, type Provider, type Slot } from "@/lib/agents/models";
import { isLocalProvider } from "@/lib/local/shared";

/** Provider and model for one agent, offering the models that provider's key can reach. */
export function ModelPicker(props: {
  slot: Slot;
  provider: Provider;
  model: string;
  available: Record<string, string[]>;
  /** The efforts OpenRouter lists for each of its models. */
  openrouterEfforts?: Record<string, string[]>;
  effort?: Effort | null;
  fast?: boolean;
}) {
  const tr = useT();
  const [provider, setProvider] = useState(props.provider);
  const [model, setModel] = useState(props.model);
  const [effort, setEffort] = useState<string>(props.effort ?? "");
  const [fast, setFast] = useState(props.fast ?? false);
  const models = props.available[provider] ?? [];
  const suggested = SUGGESTED_MODELS[provider]?.[props.slot];
  const differs = suggested && (model !== suggested.model || (suggested.effort && effort !== suggested.effort));
  const options = modelOptions(
    { provider, model }, provider === "openrouter" ? props.openrouterEfforts?.[model] : undefined,
  );
  return (
    <>
      <label>
        <T k="Provider" />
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
        <T k="Model" />
        {models.length ? (
          <select name={`${props.slot}.model`} value={model} onChange={(e) => setModel(e.target.value)} className={field}>
            {!models.includes(model) && <option value={model}>{tr("{model} (not available)", { model: model })}</option>}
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
            {models.length ? <T k={"Pick an available model."} /> : <T k={"No models found for this provider."} />}
          </span>
        )}
      </label>
      {options.efforts.length > 0 && (
        <label>
          <T k="Reasoning effort" />
          <select name={`${props.slot}.effort`} value={effort} onChange={(e) => setEffort(e.target.value)} className={field}>
            <option value="">{tr("Model default")}</option>
            {options.efforts.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
      )}
      {differs && (
        <button
          type="button" className="text-primary justify-self-start self-end py-2 text-sm underline"
          onClick={() => {
            setModel(suggested.model);
            setEffort(suggested.effort ?? "");
          }}
        >
          <T k="Use suggested: {model}{a1}" v={{ model: suggested.model, a1: suggested.effort && tr(", {effort} reasoning", { effort: suggested.effort }) }} />
        </button>
      )}
      {options.fast && (
        <label className="flex items-center gap-2 self-end py-2">
          <input type="checkbox" name={`${props.slot}.fast`} checked={fast} onChange={(e) => setFast(e.target.checked)} />
          <T k="Fast mode (2× price)" />
        </label>
      )}
    </>
  );
}
