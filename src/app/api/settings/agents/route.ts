import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { deleteCustomAgent, saveCustomAgent } from "@/lib/custom-agents";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const remove = form.get("remove");
  let done = "saved";
  if (typeof remove === "string") {
    await deleteCustomAgent(getDb(), user.id, remove);
    done = "removed";
  } else if (!await saveCustomAgent(getDb(), user.id, form)) done = "error";
  return NextResponse.redirect(appUrl(`/settings?agent=${done}#agents`), 303);
}
