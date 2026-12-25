import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { addTask, BoardError, clearFinished, moveTask, removeTask, setBoard } from "@/lib/board";
import { kickBoard } from "@/lib/board/runner";
import { appUrl } from "@/lib/config";
import { msg } from "@/lib/i18n";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "");
  const db = getDb();
  const id = text("id");
  let error = "";
  try {
    switch (text("action")) {
      case "add":
        await addTask(db, user.id, {
          projectId: text("projectId"), prompt: text("prompt"), openPullRequest: form.has("openPullRequest"),
        });
        kickBoard();
        break;
      case "up":
      case "down":
        await moveTask(db, user.id, id, text("action") === "up");
        break;
      case "remove":
        await removeTask(db, user.id, id);
        break;
      case "clear":
        await clearFinished(db, user.id);
        break;
      case "start": {
        // Sent as an instant by the browser, which knows the user's time zone.
        const at = text("startsAt") ? new Date(text("startsAt")) : null;
        if (at && Number.isNaN(at.getTime())) throw new BoardError(msg("Choose a valid time."));
        await setBoard(db, user.id, true, at);
        kickBoard();
        break;
      }
      case "pause":
        await setBoard(db, user.id, false);
        break;
    }
  } catch (e) {
    if (!(e instanceof BoardError)) throw e;
    error = e.message;
  }
  return NextResponse.redirect(appUrl(`/board${error ? `?error=${encodeURIComponent(error)}` : ""}`), 303);
}
