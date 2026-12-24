import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { isAgentId } from "@/lib/terminal/agents";
import { ClaudeSandboxes } from "@/sandbox/claude";

/** Deletes the user's saved login of one terminal agent (`agent` in the form). */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const chosen = (await request.formData().catch(() => null))?.get("agent");
  const agent = isAgentId(chosen) ? chosen : "claude";
  let done = "signed-out";
  try {
    await new ClaudeSandboxes().signOut(user.id, agent);
  } catch (error) {
    console.error("Agent sign-out:", error instanceof Error ? error.message : error);
    done = "failed";
  }
  return NextResponse.redirect(appUrl(`/settings?claude=${done}`), 303);
}
