import { NextResponse, type NextRequest } from "next/server";

import { getDb } from "@/db";
import { deleteSession, SESSION_COOKIE } from "@/lib/auth/session";
import { appUrl } from "@/lib/config";

export async function POST(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE)?.value;
  if (cookie) await deleteSession(getDb(), cookie);
  const response = NextResponse.redirect(appUrl("/"), 303);
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
