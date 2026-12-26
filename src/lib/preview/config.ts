import { msg } from "@/lib/i18n";
/** Where previews are served. The app in them is untrusted, so it needs an origin of its own. */
export function previewConfig(env: Record<string, string | undefined> = process.env) {
  if (!env.PREVIEW_URL) return { problem: msg("PREVIEW_URL is not set.") } as const;
  let url: URL, app: URL;
  try {
    url = new URL(env.PREVIEW_URL);
    app = new URL(env.APP_URL ?? "");
  } catch {
    return { problem: msg("PREVIEW_URL and APP_URL must be full URLs, such as https://preview.example.com.") } as const;
  }
  // Cookies ignore ports, so another port on the same hostname would share them.
  if (url.hostname === app.hostname) return { problem: msg("PREVIEW_URL must use a different hostname than Plenum.") } as const;
  return { origin: url.origin, appOrigin: app.origin, secure: url.protocol === "https:" } as const;
}

export const PREVIEW_PORT = Number(process.env.PREVIEW_PORT) || 3001;
