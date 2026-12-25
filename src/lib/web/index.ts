/**
 * The agents' web access: search through the provider the operator configured, and reading public pages.
 * Pages are fetched by the server, so only public addresses are reachable (MODEL_ALLOWED_HOSTS does not
 * apply), and a project that asks before new websites is asked here too.
 */
import { isIP } from "node:net";

import { fetch as undiciFetch } from "undici";

import { BlockedAddressError, isPublicAddress, publicOnly } from "@/lib/agents/guarded-fetch";
import { msg } from "@/lib/i18n";

const MAX_BYTES = 2_000_000;
const PAGE_CHARS = 15_000;
const MAX_REDIRECTS = 5;
const RESULTS = 8;
const TIMEOUT_MS = 30_000;

export type Found = { output: string; sources: string[] };
/** Whether the project lets this host be read. */
export type MayReach = (host: string) => Promise<boolean>;

const provider = () =>
  process.env.BRAVE_SEARCH_API_KEY ? "brave" : process.env.TAVILY_API_KEY ? "tavily"
    : process.env.SEARXNG_URL ? "searxng" : null;

export const canSearch = () => provider() !== null;

const oneLine = (value: unknown, max: number) => String(value ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max);

type Hit = { title?: unknown; url?: unknown; description?: unknown; content?: unknown };

export async function webSearch(query: string, signal: AbortSignal): Promise<Found> {
  const name = provider();
  if (!name) throw new Error(msg("Web search is not configured on this server."));
  const q = query.trim().slice(0, 400);
  if (!q) throw new Error(msg("The query is empty."));
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  // These addresses come from the operator, so a SearXNG on a private network is fine.
  const response = name === "brave"
    ? await fetch(`https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q, count: String(RESULTS) })}`,
      { headers: { "x-subscription-token": process.env.BRAVE_SEARCH_API_KEY!, accept: "application/json" }, signal: timeout })
    : name === "tavily"
      ? await fetch("https://api.tavily.com/search", {
        method: "POST", signal: timeout,
        headers: { authorization: `Bearer ${process.env.TAVILY_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ query: q, max_results: RESULTS }),
      })
      : await fetch(`${process.env.SEARXNG_URL!.replace(/\/$/, "")}/search?${new URLSearchParams({ q, format: "json" })}`,
        { signal: timeout });
  if (!response.ok) throw new Error(msg(`The search provider answered ${response.status}.`));
  const body = await response.json() as { web?: { results?: Hit[] }; results?: Hit[] };
  const hits = ((name === "brave" ? body.web?.results : body.results) ?? [])
    .flatMap((hit) => {
      const url = URL.parse(String(hit.url ?? ""));
      return url && /^https?:$/.test(url.protocol) ? [{ ...hit, url: url.href }] : [];
    })
    .slice(0, RESULTS);
  return {
    sources: hits.map((hit) => hit.url),
    output: hits.map((hit, i) =>
      `${i + 1}. ${oneLine(hit.title, 200)}\n${hit.url}\n${oneLine(hit.description ?? hit.content, 300)}`).join("\n\n")
      || "No results.",
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const UNSHOWN = /^(script|style|noscript|svg|template|head)$/;
const BLOCK = /^(p|div|section|article|ul|ol|table|tr|pre|blockquote|br|header|footer|nav|main)$/;

/**
 * The page's tags turned into line breaks, list marks and links. One pass, because a page is a
 * stranger's text: a pattern that rescans for a closing mark can hold the server for minutes.
 */
function strip(html: string, base: URL) {
  const out: string[] = [];
  const unclosed = new Set<string>();
  let link: { url: URL; from: number } | undefined;
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) break;
    out.push(html.slice(at, open));
    const comment = html.startsWith("<!--", open);
    const close = html.indexOf(comment ? "-->" : ">", open);
    // The rest has no tag left to find.
    if (close < 0) {
      at = open;
      break;
    }
    at = close + (comment ? 3 : 1);
    if (comment) continue;
    const tag = html.slice(open + 1, close);
    const [, slash, name = ""] = /^(\/?)([a-z][a-z0-9]*)?/i.exec(tag)!;
    const element = name.toLowerCase();
    if (!slash && UNSHOWN.test(element) && !unclosed.has(element)) {
      const end = new RegExp(`</${element}\\s*>`, "gi");
      end.lastIndex = at;
      if (end.exec(html)) at = end.lastIndex;
      else unclosed.add(element);
    } else if (element === "a" && !slash) {
      const href = /\shref\s*=\s*(?:"([^"#][^"]*)"|'([^'#][^']*)')/i.exec(tag);
      const url = href && URL.parse(href[1] ?? href[2], base);
      link = url && /^https?:$/.test(url.protocol) ? { url, from: out.length } : undefined;
    } else if (element === "a" && link) {
      const label = out.splice(link.from).join("");
      out.push(label.trim() ? `[${label}](${link.url.href})` : label);
      link = undefined;
    } else if (element === "li" && !slash) out.push("\n- ");
    else if (/^h[1-6]$/.test(element)) out.push(slash ? "\n" : `\n\n${"#".repeat(Number(element[1]))} `);
    else if (BLOCK.test(element)) out.push("\n");
  }
  out.push(html.slice(at));
  return out.join("");
}

/** The readable text of a page, with links kept so that documentation can be followed. */
export function htmlToText(html: string, base: URL) {
  return strip(html, base)
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? all;
      const point = Number(code[1] === "x" || code[1] === "X" ? `0x${code.slice(2)}` : code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : all;
    })
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** What a page may be: http or https on their usual ports, without a user name in the address. */
export function webUrl(value: string, base?: URL) {
  const url = URL.parse(value, base);
  if (!url || !/^https?:$/.test(url.protocol)) throw new Error(msg("Only http and https addresses can be read."));
  if (url.port || url.username || url.password) throw new Error(msg("The address may not name a port or a user."));
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError(url.host);
  url.hash = "";
  return url;
}

type Get = (url: URL, signal: AbortSignal) => Promise<Response>;

const get: Get = (url, signal) =>
  (undiciFetch as unknown as (input: URL, init: object) => Promise<Response>)(url, {
    redirect: "manual", signal, dispatcher: publicOnly,
    headers: { accept: "text/html,text/markdown,text/plain,application/json;q=0.9,*/*;q=0.1", "user-agent": "Plenum" },
  });

async function readCapped(response: Response) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_BYTES) break;
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString("utf8");
}

export async function webFetch(
  address: string, start: number, mayReach: MayReach, signal: AbortSignal, request: Get = get,
): Promise<Found> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  let url = webUrl(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // Each redirect is a new website to ask about.
    if (!(await mayReach(url.hostname))) {
      throw new Error(`${url.hostname} is not allowed. The user can allow it in this project, then try again.`);
    }
    signal.throwIfAborted();
    // The wait for the user's answer is not part of the page's time limit.
    const response = await request(url, hop ? timeout : AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]))
      .catch((error: unknown) => {
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        throw cause instanceof Error ? cause : new Error(msg("The page could not be read."));
      });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = webUrl(location, url);
      continue;
    }
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || (type && !/^text\/|json|xml|javascript/i.test(type))) {
      await response.body?.cancel();
      throw new Error(response.ok ? `${url.href} is ${type.split(";")[0]}, not text.` : `${url.href} answered ${response.status}.`);
    }
    const body = await readCapped(response);
    const content = /html/i.test(type) ? htmlToText(body, url) : body;
    const from = Math.max(0, Math.floor(start));
    const end = from + PAGE_CHARS;
    const more = content.length > end ? `\n\n[${content.length - end} more characters. Read on with start=${end}.]` : "";
    return { sources: [url.href], output: `${url.href}\n\n${content.slice(from, end) || "(no more text)"}${more}` };
  }
  throw new Error(msg("Too many redirects."));
}
