import { getDb } from "@/db";
import { repairNext } from "@/lib/ci/repair";
import { forgeConfig, isOtherForge } from "@/lib/forges/config";
import { webhookSecret } from "@/lib/forges/hooks";
import { handleForgeWebhook } from "@/lib/forges/webhook";
import { answerMention } from "@/lib/issues/mentions";
import { msg } from "@/lib/i18n";

export async function POST(request: Request, { params }: RouteContext<"/api/forges/[forge]/webhook">) {
  const { forge } = await params;
  if (!isOtherForge(forge) || !forgeConfig(forge)) return new Response("Not found", { status: 404 });
  const secret = webhookSecret(forge);
  if (!secret) return new Response(msg("Webhooks are not configured"), { status: 503 });
  return handleForgeWebhook(getDb(), forge, secret, request, (projectId) => {
    void repairNext(projectId).catch((e: Error) => console.error("CI repair failed:", e.message));
  }, (mention) => {
    void answerMention(mention).catch((e: Error) => console.error("Mention failed:", e.message));
  });
}
