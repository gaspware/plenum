/** An answer sent from a chat service becomes a message in the conversation it was about. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { chatMessages, conversations, plans, projects, webhookDeliveries } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { mayRunFor } from "@/lib/auth/access";
import { allowedLogins } from "@/lib/config";
import { enqueue } from "@/lib/runs/queue";
import { TerminalProjectError, RunActiveError, startRun, StoppedError } from "@/lib/runs/engine";

import type { Channel } from ".";

export const MAX_REPLY = 10_000;

export const deps = { enqueue, startRun };

export async function conversationOf(db: Db, channelId: string, messageId: string) {
  const [row] = await db.select().from(chatMessages)
    .where(and(eq(chatMessages.channelId, channelId), eq(chatMessages.messageId, messageId)));
  return row?.conversationId;
}

/** False when the service delivered this one before. */
export async function firstDelivery(db: Db, id: string) {
  const [fresh] = await db.insert(webhookDeliveries).values({ id }).onConflictDoNothing().returning();
  return Boolean(fresh);
}

/** Returns what to tell the person. */
export async function answer(db: Db, channel: Channel, conversationId: string, text: string, run = deps) {
  const message = text.trim();
  if (!message || message.length > MAX_REPLY) return "That reply is empty or too long.";
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return "That conversation is gone.";
  // The conversation must be in a project of the channel's owner.
  const [found] = await db.select({ project: projects }).from(conversations)
    .innerJoin(projects, eq(conversations.projectId, projects.id))
    .where(and(eq(conversations.id, conversationId), eq(projects.userId, channel.userId)));
  if (!found) return "That conversation is gone.";
  const { project } = found;
  if (!(await mayRunFor(db, channel.userId, allowedLogins()))) return "You no longer have access to this server.";
  await recordAudit(db, project, "chat_reply", channel.kind, `${channel.kind} chat`);
  try {
    if (/^approve[.!]?$/i.test(message)) {
      const [plan] = await db.select().from(plans)
        .where(and(eq(plans.conversationId, conversationId), eq(plans.status, "draft")))
        .orderBy(desc(plans.createdAt)).limit(1);
      if (plan) {
        await run.startRun({ db }, {
          projectId: project.id, userId: channel.userId, conversationId, planId: plan.id, mode: "implement", actor: `${channel.kind} chat`,
          message: `Implement the approved plan "${plan.title}":\n\n${plan.content}`,
        });
        return "Plan approved. Building it now.";
      }
    }
    await run.enqueue({ db }, project.id, { conversationId, message, mode: "implement", kind: "steer", images: [], imageIds: [] });
    return "Sent to the agent.";
  } catch (error) {
    if (error instanceof StoppedError) return error.message;
    if (error instanceof RunActiveError) return "The project is busy. Try again when the run has finished.";
    if (error instanceof TerminalProjectError) return error.message;
    console.error("Could not take a chat reply:", (error as Error).message);
    return "Could not send that. Open Plenum to see why.";
  }
}
