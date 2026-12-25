import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getOwner } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { freeCheckout } from "@/lib/server/disk";
import { runSelfCheck } from "@/lib/server/selfcheck";
import { saveMaintenance } from "@/lib/server/state";
import { ACTIONS, redeploy, requestUpdate, type Action } from "@/lib/server/updater";

export async function POST(request: Request) {
  if (!await getOwner()) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  const action = form.get("action");
  if (action === "selfcheck") {
    await runSelfCheck(getDb()).catch((error: Error) => console.error("Self-check failed to run:", error.message));
    return NextResponse.redirect(appUrl("/server#selfcheck"), 303);
  }
  if (ACTIONS.includes(action as Action) || action === "redeploy") {
    const asked = action === "redeploy" ? await redeploy() : await requestUpdate(action as Action);
    return NextResponse.redirect(appUrl(`/server?asked=${asked ? action : "failed"}#upgrade`), 303);
  }
  if (action === "limit") {
    const minFreeGb = Number(form.get("minFreeGb") || NaN);
    if (!Number.isInteger(minFreeGb) || minFreeGb < 0 || minFreeGb > 10_000) {
      return new Response("Invalid request", { status: 400 });
    }
    await saveMaintenance({ minFreeGb });
    return NextResponse.redirect(appUrl("/server#cleanup"), 303);
  }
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
