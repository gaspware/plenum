import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { ClaudeSandboxes } from "@/sandbox/claude";

/** Deletes the user's saved Claude Code login. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  let done = "signed-out";
  try {
    await new ClaudeSandboxes().signOut(user.id);
  } catch (error) {
    console.error("Claude Code sign-out:", error instanceof Error ? error.message : error);
    done = "failed";
  }
  return NextResponse.redirect(appUrl(`/settings?claude=${done}`), 303);
}
