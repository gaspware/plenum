/** What changes between the browser's request and the app in the sandbox, and back. */
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";

export const COOKIE = "plenum_preview";
export const cookieName = (secure: boolean) => (secure ? `__Host-${COOKIE}` : COOKIE);

export function readCookie(header: string | undefined, name: string) {
  for (const part of header?.split(";") ?? []) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** The app sees a local request, as dev servers expect, and never Plenum's preview cookies. */
export function upstreamHeaders(headers: IncomingHttpHeaders, port: number, origin: string): OutgoingHttpHeaders {
  const local = `http://localhost:${port}`;
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!name.startsWith("x-forwarded-") && name !== "forwarded" && name !== "x-real-ip") out[name] = value;
  }
  out.host = `localhost:${port}`;
  if (headers.origin === origin) out.origin = local;
  if (headers.referer?.startsWith(`${origin}/`)) out.referer = local + headers.referer.slice(origin.length);
  const cookies = headers.cookie?.split(";").map((c) => c.trim())
    .filter((c) => c && !c.split("=")[0].replace("__Host-", "").startsWith(COOKIE));
  if (cookies?.length) out.cookie = cookies.join("; ");
  else delete out.cookie;
  // Pages are edited on the way back, so they must not be compressed or answered from a cache.
  if (headers.accept?.includes("text/html")) {
    out["accept-encoding"] = "identity";
    delete out["if-none-match"];
    delete out["if-modified-since"];
  }
  return out;
}

export function downstreamHeaders(headers: IncomingHttpHeaders, port: number, appOrigin: string): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = { ...headers };
  // Only Plenum may frame the preview, whatever the app says.
  delete out["x-frame-options"];
  delete out["clear-site-data"];
  delete out["strict-transport-security"];
  delete out["service-worker-allowed"];
  const policies = [headers["content-security-policy"] ?? []].flat()
    .map((policy) => policy.split(";").filter((part) => !/^\s*frame-ancestors(\s|$)/i.test(part)).join(";"))
    .filter((policy) => policy.trim());
  Object.assign(out, { "content-security-policy": [...policies, `frame-ancestors ${appOrigin}`] });
  if (headers.location) {
    out.location = headers.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0):${port}(?=/|$)`), "") || "/";
  }
  // A Domain attribute could reach Plenum's hostname.
  if (headers["set-cookie"]) {
    out["set-cookie"] = headers["set-cookie"]
      .filter((c) => !c.replace("__Host-", "").startsWith(COOKIE))
      .map((c) => c.replace(/;\s*domain=[^;]*/gi, ""));
  }
  return out;
}

/** Puts the bridge script at the start of the page's head. */
export function injectScript(html: string, src: string) {
  const tag = `<script src="${src}"></script>`;
  const at = /<head(\s[^>]*)?>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  const index = at ? at.index + at[0].length : 0;
  return html.slice(0, index) + tag + html.slice(index);
}
