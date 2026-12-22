import { getDb } from "@/db";
import { repairNext } from "@/lib/ci/repair";
import { handleWebhook } from "@/lib/ci/webhook";

export async function POST(request: Request) {
  const secret = process.env.GITHUB_APP_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhooks are not configured", { status: 503 });
  return handleWebhook(getDb(), secret, request, (projectId) => {
    void repairNext(projectId).catch((e: Error) => console.error("CI repair failed:", e.message));
  });
}
