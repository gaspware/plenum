/** The settings form for an OpenAI-compatible API, validated. */
export function parseEndpoint(form: FormData) {
  const raw = String(form.get("baseUrl") ?? "").trim();
  if (raw.length > 500 || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  const models = [...new Set(String(form.get("models") ?? "").split(/[\n,]/).map((m) => m.trim()).filter(Boolean))];
  if (models.length > 100 || models.some((m) => m.length > 200)) return null;
  return { url, baseUrl: url.href.replace(/\/+$/, ""), key: String(form.get("key") ?? "").trim(), models };
}
