/** Alerts outside the app: browser push, and email when configured. */
import { and, asc, eq, notInArray, desc } from "drizzle-orm";

import type { Db } from "@/db";
import { alertSettings, projects, pushSubscriptions, users } from "@/db/schema";
import { sendChat } from "@/lib/chat";
import { appUrl } from "@/lib/config";

import { emailConfigured, sendEmail } from "./email";
import { isLocale, translate, type Locale } from "@/lib/i18n";
import { ALERTS, type Alert } from "./kinds";
import { sendPush, type Payload, type Target } from "./push";

export const MAX_DEVICES = 10;

export type Senders = { push: typeof sendPush; email: typeof sendEmail; chat?: typeof sendChat };
const SENDERS: Senders = { push: sendPush, email: sendEmail, chat: sendChat };

export async function getAlertSettings(db: Db, userId: string) {
  const [row] = await db.select().from(alertSettings).where(eq(alertSettings.userId, userId));
  return row ?? { userId, finished: true, failed: true, needsYou: true, email: null };
}

export async function saveAlertSettings(
  db: Db, userId: string, values: { finished: boolean; failed: boolean; needsYou: boolean; email?: string | null },
) {
  await db.insert(alertSettings).values({ userId, ...values })
    .onConflictDoUpdate({ target: alertSettings.userId, set: values });
}

export const listDevices = (db: Db, userId: string) =>
  db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId))
    .orderBy(asc(pushSubscriptions.createdAt));

/** A browser has one endpoint, so it follows whoever signed in to it last. */
export async function subscribeDevice(db: Db, userId: string, target: Target, device: string) {
  const values = { userId, ...target, device };
  await db.insert(pushSubscriptions).values(values)
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
  const keep = db.select({ id: pushSubscriptions.id }).from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId)).orderBy(desc(pushSubscriptions.createdAt)).limit(MAX_DEVICES);
  await db.delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), notInArray(pushSubscriptions.id, keep)));
}

export async function hasDevice(db: Db, userId: string, endpoint: string) {
  const [row] = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  return Boolean(row);
}

export async function removeDevice(db: Db, userId: string, by: { id: string } | { endpoint: string }) {
  const match = "id" in by ? eq(pushSubscriptions.id, by.id) : eq(pushSubscriptions.endpoint, by.endpoint);
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), match));
}

async function deliver(db: Db, userId: string, email: string | null, payload: Payload, send: Senders, locale: Locale) {
  const devices = await listDevices(db, userId);
  const results = await Promise.all(devices.map(async (device) => {
    const result = await send.push(device, payload);
    if (result === "gone") await removeDevice(db, userId, { id: device.id });
    return result;
  }));
  const emailed = email && emailConfigured() ? await send.email(email, payload, locale) : null;
  return { sent: results.filter((r) => r === "sent").length, failed: results.filter((r) => r !== "sent").length, emailed };
}

/** The language someone chose; alerts have no browser to ask. */
export async function localeOf(db: Db, userId: string): Promise<Locale> {
  const [user] = await db.select({ locale: users.locale }).from(users).where(eq(users.id, userId));
  return isLocale(user?.locale) ? user.locale : "en";
}

type Event = { projectId: string; conversationId?: string | null; alert: Alert };

export async function sendAlert(db: Db, { projectId, conversationId, alert }: Event, send = SENDERS) {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!project) return;
  const settings = await getAlertSettings(db, project.userId);
  const { category, title } = ALERTS[alert];
  if (!settings[category]) return;
  const kind = ALERTS[alert];
  const path = "path" in kind ? kind.path : `/projects/${projectId}${conversationId ? `?conversation=${conversationId}` : ""}`;
  const locale = await localeOf(db, project.userId);
  const payload = { title: translate(locale, title), body: project.repository, url: appUrl(path).href, tag: conversationId ?? projectId };
  const [result] = await Promise.all([
    deliver(db, project.userId, settings.email, payload, send, locale),
    send.chat?.(db, project.userId, payload, { projectId, conversationId, plan: alert === "plan" }),
  ]);
  return result;
}

/** For what concerns the whole instance rather than one project. */
export async function alertOwner(db: Db, userId: string, alert: Alert, send = SENDERS) {
  const settings = await getAlertSettings(db, userId);
  const kind = ALERTS[alert];
  if (!settings[kind.category]) return;
  const path = "path" in kind ? kind.path : "/backups";
  const locale = await localeOf(db, userId);
  const payload = { title: translate(locale, kind.title), body: translate(locale, "Open Plenum to see why."), url: appUrl(path).href, tag: alert };
  const [result] = await Promise.all([
    deliver(db, userId, settings.email, payload, send, locale), send.chat?.(db, userId, payload),
  ]);
  return result;
}

/** An alert never delays or fails the work it reports. */
export function alertInBackground(db: Db, event: Event) {
  void sendAlert(db, event).catch((e: Error) => console.error("Could not send an alert:", e.message));
}

export async function sendTest(db: Db, userId: string, send = SENDERS) {
  const { email } = await getAlertSettings(db, userId);
  const locale = await localeOf(db, userId);
  return deliver(db, userId, email, {
    title: translate(locale, "Test alert"), body: translate(locale, "Alerts from Plenum work."), url: appUrl("/settings#alerts").href, tag: "test",
  }, send, locale);
}
