/** What to tell the user when a request failed. `response` is null when none arrived. */
export async function problem(response: Response | null | undefined, fallback: string) {
  if (!response) return "Could not reach Plenum. Check your connection and try again.";
  const text = (await response.text().catch(() => "")).trim();
  // An error page from a proxy is HTML, not a message.
  if (text && !text.startsWith("<")) return text;
  return `${fallback} (error ${response.status}). The server log may say why.`;
}
