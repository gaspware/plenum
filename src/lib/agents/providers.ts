import type { Discovery } from "./discovery";
import type { Provider } from "./models";
import { msg } from "@/lib/i18n";

export const PROVIDER_INFO: Record<Provider, { label: string; keyUrl?: string }> = {
  anthropic: { label: "Anthropic", keyUrl: "https://console.anthropic.com/settings/keys" },
  openai: { label: "OpenAI", keyUrl: "https://platform.openai.com/api-keys" },
  google: { label: "Google", keyUrl: "https://aistudio.google.com/apikey" },
  mistral: { label: "Mistral", keyUrl: "https://console.mistral.ai/api-keys" },
  lumo: { label: "Proton Lumo", keyUrl: "https://lumo.proton.me" },
  openrouter: { label: "OpenRouter", keyUrl: "https://openrouter.ai/settings/keys" },
  "openai-compatible": { label: msg("OpenAI-compatible API") },
  ollama: { label: "Ollama" },
  lmstudio: { label: "LM Studio" },
};

export const PROBLEMS: Record<Extract<Discovery, { ok: false }>["reason"], string> = {
  "no-key": msg("No key yet."),
  blocked: msg("That address is private. The server's operator can allow it with MODEL_ALLOWED_HOSTS."),
  rejected: msg("The provider rejected this key. Check it and save it again."),
  unreachable: msg("Could not reach the provider. Try checking again."),
  empty: msg("The key works, but no usable models were returned."),
};
