import { NextResponse, type NextRequest } from "next/server";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Refuses cross-site state changes. Clients that send no header, such as webhooks, pass. */
export function proxy(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (!SAFE_METHODS.has(request.method) && site !== null && site !== "same-origin" && site !== "none") {
    return new NextResponse("Cross-site request refused", { status: 403 });
  }
  return NextResponse.next();
}
