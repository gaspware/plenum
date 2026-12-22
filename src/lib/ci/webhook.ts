/** Verifies a delivery and handles it once. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { webhookDeliveries } from "@/db/schema";

import { parseCiEvent, recordCiResult } from "./events";

export function validSignature(secret: string, body: string, signature: string | null) {
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const given = Buffer.from(signature ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * `repair` is told which projects have work waiting, and `comment` gets every other event.
 * Neither may block the reply to GitHub.
 */
export async function handleWebhook(
  db: Db,
  secret: string,
  request: Request,
  repair: (projectId: string) => void,
  comment?: (event: string, payload: unknown) => void,
) {
  const body = await request.text();
  if (!validSignature(secret, body, request.headers.get("x-hub-signature-256"))) {
    return new Response("Invalid signature", { status: 401 });
  }
  const delivery = request.headers.get("x-github-delivery");
  const event = request.headers.get("x-github-event");
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Invalid payload", { status: 400 });
  }
  if (!delivery || !event) return new Response("Invalid delivery", { status: 400 });
  const [fresh] = await db.insert(webhookDeliveries).values({ id: delivery }).onConflictDoNothing().returning();
  if (!fresh) return new Response("Already handled", { status: 200 });
  try {
    const result = parseCiEvent(event, payload);
    if (!result) comment?.(event, payload);
    else for (const projectId of await recordCiResult(db, result)) repair(projectId);
  } catch (error) {
    // So that a redelivery is handled.
    await db.delete(webhookDeliveries).where(eq(webhookDeliveries.id, delivery));
    throw error;
  }
  return new Response("Accepted", { status: 202 });
}
