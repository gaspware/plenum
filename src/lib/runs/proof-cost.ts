import type { Proof } from "./events";

export function proofCost({ tokens, costUsd, unpricedTokens }: Proof) {
  const count = `${tokens.toLocaleString("en-US")} tokens`;
  if (unpricedTokens >= tokens && tokens) return count;
  return `$${costUsd.toFixed(costUsd < 1 ? 3 : 2)}${unpricedTokens ? " plus unpriced models" : ""}, ${count}`;
}
