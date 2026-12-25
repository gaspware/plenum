import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { discoverModels } from "@/lib/agents/discovery";
import { getCurrentUser } from "@/lib/auth/current-user";
import { appUrl } from "@/lib/config";
import { createChat } from "@/lib/quick-chat";

/** Starts a chat with the chosen "provider|model". */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const chosen = String((await request.formData()).get("model") ?? "");
  const [provider, ...rest] = chosen.split("|");
  const model = rest.join("|");
  const db = getDb();
  const found = (await discoverModels(db, user.id)).find((p) => p.provider === provider);
  if (!found?.result.ok || !found.result.models.includes(model)) return new Response("Unknown model", { status: 400 });
  const chat = await createChat(db, user.id, found.provider, model);
  return NextResponse.redirect(appUrl(`/chat/${chat.id}`), 303);
}
