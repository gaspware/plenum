import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { deleteModelKey, saveEndpoint, saveModelKey } from "@/lib/agents/keys";
import { parseEndpoint } from "@/lib/agents/endpoint";
import { assertReachable, BlockedAddressError } from "@/lib/agents/guarded-fetch";
import { recordAudit } from "@/lib/audit";
import { isProvider } from "@/lib/agents/models";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { isLocalProvider } from "@/lib/local/shared";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const provider = String(form.get("provider"));
  if (!isProvider(provider) || isLocalProvider(provider)) return new Response("Unknown provider", { status: 400 });
  const key = String(form.get("key") ?? "").trim();
  let done = "";
  if (form.has("remove")) {
    await deleteModelKey(getDb(), user.id, provider);
    done = "?removed";
  } else if (provider === "openai-compatible") {
    const endpoint = parseEndpoint(form);
    done = "?error=url";
    if (endpoint) {
      try {
        await assertReachable(endpoint.url);
        await saveEndpoint(getDb(), user.id, endpoint);
        done = "?saved";
      } catch (error) {
        if (error instanceof BlockedAddressError) done = "?error=blocked";
        else if ((error as NodeJS.ErrnoException).code !== "ENOTFOUND") throw error;
      }
    }
  } else if (key) {
    await saveModelKey(getDb(), user.id, provider, key);
    done = "?saved";
  }
  if (done === "?saved" || done === "?removed") {
    const what = done === "?saved" ? "Saved" : "Removed";
    await recordAudit(getDb(), { userId: user.id }, "key", `${what} the ${provider} model key`, user.login);
  }
  return NextResponse.redirect(appUrl(`/settings${done}`), 303);
}
