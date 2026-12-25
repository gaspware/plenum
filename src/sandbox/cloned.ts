/** Which further repositories are known to be in a checkout's volume, so that each is looked for once. */
const shared = globalThis as { plenumCloned?: Set<string> };
export const cloned = (shared.plenumCloned ??= new Set<string>());

export function forgetCloned(checkout: string) {
  for (const key of cloned) if (key.startsWith(`${checkout}:`)) cloned.delete(key);
}
