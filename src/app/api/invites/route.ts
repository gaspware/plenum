import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { createInvite } from "@/lib/auth/accounts";
import { getOwner } from "@/lib/auth/current-user";
import { normalizeEmail } from "@/lib/auth/password";
import { appUrl } from "@/lib/config";
import { msg } from "@/lib/i18n";

export async function POST(request: Request) {
  if (!(await getOwner())) return new Response("Forbidden", { status: 403 });
  const email = normalizeEmail((await request.json()).email);
  if (!email) return new Response(msg("Enter an email address."), { status: 400 });
  const invite = await createInvite(getDb(), email);
  if (!invite) return new Response(msg("That is your own account."), { status: 400 });
  return NextResponse.json({ url: appUrl(`/invite/${invite.token}`).href, existing: invite.existing, unconfirmed: invite.unconfirmed });
}
