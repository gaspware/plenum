/** What the model is sent of earlier tool results. The stored history keeps them whole. */
import type { ModelMessage, ToolResultPart } from "ai";

/** The newest results, in characters, that are always sent whole. */
const KEEP = 40_000;
/**
 * The cut moves only in steps of this size: each move changes the start of the prompt, which the provider
 * then has to cache again.
 */
const BATCH = 40_000;
const SMALL = 1_000;
const DROPPED = "[An earlier result, left out to save tokens. Run the tool again if you need it.]";
export const UNCHANGED = "Unchanged since you last read this: see that result above.";

const size = (part: ToolResultPart) => ("value" in part.output ? JSON.stringify(part.output.value).length : 0);
const results = (messages: ModelMessage[]) =>
  messages.flatMap((m) => (m.role === "tool" ? m.content.filter((p) => p.type === "tool-result") : []));

export function trimResults(messages: ModelMessage[]): ModelMessage[] {
  const total = results(messages).reduce((sum, part) => sum + size(part), 0);
  const cut = Math.floor((total - KEEP) / BATCH) * BATCH;
  if (cut <= 0) return messages;
  let seen = 0;
  return messages.map((message): ModelMessage => {
    if (message.role !== "tool") return message;
    const content = message.content.map((part) => {
      if (part.type !== "tool-result") return part;
      const length = size(part);
      seen += length;
      return seen <= cut && length > SMALL ? { ...part, output: { type: "text" as const, value: DROPPED } } : part;
    });
    return { ...message, content };
  });
}

/** Whether that call's result is still in the messages, word for word. */
export const stillShown = (messages: ModelMessage[], toolCallId: string, output: string) =>
  results(messages).some((p) => p.toolCallId === toolCallId && "value" in p.output && p.output.value === output);
