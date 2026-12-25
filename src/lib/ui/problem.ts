import { browserT } from "@/lib/i18n";

/** What to tell the user when a request failed. `response` is null when none arrived. */
export async function problem(response: Response | null | undefined, fallback: string) {
  if (!response) return browserT("Could not reach Plenum. Check your connection and try again.");
  const text = (await response.text().catch(() => "")).trim();
  // An error page from a proxy is HTML, not a message.
  if (text && !text.startsWith("<")) return browserT(text);
  return browserT("{fallback} (error {status}). The server log may say why.", { fallback: browserT(fallback), status: response.status });
}
