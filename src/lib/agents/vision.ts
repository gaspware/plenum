/** Whether a model accepts images. Undefined when the provider does not say. */
import { providerModels } from "./discovery";
import type { Credential } from "./keys";
import type { Target } from "./models";

export async function visionOf({ provider, model }: Target, credential: Credential): Promise<boolean | undefined> {
  if (provider === "anthropic" || provider === "google") return true;
  if (provider === "lumo" && /^lumo-(lite|max)/.test(model)) return true;
  if (provider === "openai") return !/^(gpt-3|gpt-4(-\d{4})?$|o1-mini|o3-mini)/.test(model);
  const found = await providerModels(provider, credential);
  return found.ok ? found.vision?.[model] : undefined;
}
