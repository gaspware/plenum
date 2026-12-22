import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getOwner } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { freeCheckout } from "@/lib/server/disk";

export async function POST(request: Request) {
  if (!await getOwner()) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  const action = form.get("action");
  if (!/^[0-9a-f-]{36}$/i.test(id) || (action !== "prune" && action !== "remove")) {
    return new Response("Invalid request", { status: 400 });
  }
  let done = "done";
  await freeCheckout(getDb(), id, action).catch((error: Error) => {
    console.error("Could not free disk space:", error.message);
    done = "failed";
  });
  return NextResponse.redirect(appUrl(`/server?freed=${done}#disk`), 303);
}
