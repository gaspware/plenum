import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { cookieOptions, deleteSession, SESSION_COOKIE } from "@/lib/auth/session";
import { appUrl } from "@/lib/config";

export async function POST(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE)?.value;
  if (cookie) await deleteSession(getDb(), cookie);
  const response = NextResponse.redirect(appUrl("/"), 303);
  // Expired with the same attributes: a browser ignores a `__Host-` cookie sent without Secure.
  response.cookies.set(SESSION_COOKIE, "", cookieOptions(0));
  return response;
}
