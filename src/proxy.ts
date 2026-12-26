import { NextResponse, type NextRequest } from "next/server";
import { msg } from "@/lib/i18n";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Without Sec-Fetch-Site, which plain http does not get, browsers still send Origin. */
function otherOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  if (!URL.canParse(origin)) return true;
  // APP_URL too, for a reverse proxy that rewrites Host.
  const own = [request.headers.get("host"), URL.parse(process.env.APP_URL ?? "")?.host];
  return !own.includes(new URL(origin).host);
}

/** Refuses cross-site state changes. Clients that send neither header, such as webhooks, pass. */
export function proxy(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  const foreign = site === null ? otherOrigin(request) : site !== "same-origin" && site !== "none";
  // The user's apps report from their own origins; the route takes a key, never a cookie.
  if (!SAFE_METHODS.has(request.method) && foreign && request.nextUrl.pathname !== "/api/report") {
    return new NextResponse(msg("Cross-site request refused"), { status: 403 });
  }
  const response = NextResponse.next();
  // Read while running: the image is built before APP_URL is known.
  if (process.env.APP_URL?.startsWith("https://")) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
