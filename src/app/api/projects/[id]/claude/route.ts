import { answerQuestion, ChatBusyError, chatState, MAX_MESSAGE, resetChat, sendMessage, stopChat } from "@/lib/claude/chat";
import { hasEditors } from "@/lib/projects/sharing";
import { isRunActive, StoppedError } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { isStopped } from "@/lib/stop/state";
import { projectEnv } from "@/lib/variables";
import { claudeKey, ClaudeSandboxes, sharedEnv } from "@/sandbox/claude";
import { claudeConfig } from "@/sandbox/config";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/claude">;

/** The signed-in user's checkout, when the server has the chat view turned on. */
async function own(request: Request, { params }: Context) {
  if (!claudeConfig().chat) return null;
  const found = await ownCheckout((await params).id, request);
  return found && { ...found, key: claudeKey(found.project.workspace), sandbox: new ClaudeSandboxes(found.user.id) };
}

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(request: Request, context: Context) {
  const chat = await own(request, context);
  return chat ? Response.json(chatState(chat.key)) : notFound();
}

/** `{ message }` sends, `{ question, allow }` answers, `{ reset: true }` starts over. */
export async function POST(request: Request, context: Context) {
  const chat = await own(request, context);
  if (!chat) return notFound();
  const body = await request.json().catch(() => null);
  try {
    if (typeof body?.question === "string" && typeof body.allow === "boolean") {
      if (!(await answerQuestion(chat.sandbox, chat.key, body.question, body.allow))) {
        return new Response(msg("That question is no longer open."), { status: 409 });
      }
    } else if (body?.reset === true) {
      resetChat(chat.key);
    } else if (typeof body?.message === "string" && body.message.trim() && body.message.length <= MAX_MESSAGE) {
      if (isRunActive(chat.project.workspace)) {
        return new Response(msg("A Plenum agent is working on these files. Wait for it, or stop it."), { status: 409 });
      }
      if (await isStopped(chat.db, chat.project.userId)) return new Response(new StoppedError().message, { status: 409 });
      const { env } = await projectEnv(chat.db, chat.project.id);
      await sendMessage(chat.sandbox, chat.key, body.message, [...env, ...sharedEnv(await hasEditors(chat.db, chat.project.id))]);
    } else {
      return new Response("Invalid request", { status: 400 });
    }
    return Response.json(chatState(chat.key));
  } catch (error) {
    if (error instanceof ChatBusyError || error instanceof SandboxLimitError) return new Response(error.message, { status: 409 });
    console.error("Claude Code chat:", error instanceof Error ? error.message : error);
    return new Response(msg("Claude Code is not available."), { status: 502 });
  }
}

export async function DELETE(request: Request, context: Context) {
  const chat = await own(request, context);
  if (!chat) return notFound();
  await stopChat(chat.sandbox, chat.key).catch((error: Error) => console.error("Claude Code stop:", error.message));
  return new Response(null, { status: 204 });
}
