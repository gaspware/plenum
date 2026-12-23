import type { Limits } from "./budget";
import { parseInstructions, type InstructionSettings } from "./instructions";
import { EFFORTS, isProvider, modelOptions, SLOTS } from "./models";
import type { AgentSlot } from "./slots";

/** The project settings form, validated. Null if anything is out of range. */
export function parseSettings(
  form: FormData,
): { slots: AgentSlot[]; limits: Limits; testCommand: string | null; instructions: InstructionSettings; autoRepair: boolean } | null {
  let valid = true;
  const text = (name: string) => {
    const value = String(form.get(name) ?? "").trim();
    valid &&= value.length > 0 && value.length <= 200;
    return value;
  };
  const whole = (name: string) => {
    const value = Number(text(name));
    valid &&= Number.isInteger(value) && value >= 0 && value <= 2_000_000_000;
    return value;
  };
  const dollars = (name: string) => {
    const raw = String(form.get(name) ?? "").trim();
    if (!raw) return null;
    valid &&= Number(raw) >= 0 && Number.isFinite(Number(raw));
    return Number(raw);
  };
  const slots = SLOTS.map((slot) => {
    const provider = text(`${slot}.provider`);
    valid &&= isProvider(provider);
    const agent = { slot, name: text(`${slot}.name`), provider, model: text(`${slot}.model`) } as AgentSlot;
    const raw = String(form.get(`${slot}.effort`) ?? "");
    const effort = EFFORTS.find((e) => e === raw) ?? null;
    valid &&= !raw || effort !== null;
    // What the model does not take is dropped. OpenRouter's choices are the ones the form offered.
    const options = modelOptions(agent, agent.provider === "openrouter" ? EFFORTS : undefined);
    agent.effort = effort && options.efforts.includes(effort) ? effort : null;
    agent.fast = options.fast && form.get(`${slot}.fast`) === "on";
    return agent;
  });
  const limits: Limits = {
    runTokens: whole("runTokens"),
    projectTokens: whole("projectTokens"),
    runUsd: dollars("runUsd"),
    projectUsd: dollars("projectUsd"),
    maxSteps: whole("maxSteps"),
    maxSubagentCalls: whole("maxSubagentCalls"),
    ciRepairAttempts: whole("ciRepairAttempts"),
  };
  const testCommand = String(form.get("testCommand") ?? "").trim() || null;
  valid &&= (testCommand?.length ?? 0) <= 1000;
  const instructions = parseInstructions(form);
  const autoRepair = form.get("autoRepair") === "on";
  return valid && instructions ? { slots, limits, testCommand, instructions, autoRepair } : null;
}
