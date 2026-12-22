/** Vibe mode: chat, preview and publishing, without the code. A cookie, so the server renders the right layout. */
export const VIBE_COOKIE = "plenum_vibe";

export function rememberVibe(on: boolean) {
  document.cookie = `${VIBE_COOKIE}=${on ? "1" : ""}; path=/; max-age=${on ? 31_536_000 : 0}; samesite=lax`;
}
