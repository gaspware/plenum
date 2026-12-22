/** Checks what a browser's `PushSubscription.toJSON()` sent. */
export function parseSubscription(value: unknown) {
  const { endpoint, keys } = (value ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !URL.canParse(endpoint)) return null;
  if (new URL(endpoint).protocol !== "https:") return null;
  const bytes = (key: unknown, length: number): key is string =>
    typeof key === "string" && Buffer.from(key, "base64url").length === length;
  if (!bytes(keys?.p256dh, 65) || !bytes(keys?.auth, 16)) return null;
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}
