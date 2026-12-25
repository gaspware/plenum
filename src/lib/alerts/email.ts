/** Email, only when the operator sets SMTP_URL. */
import { createTransport } from "nodemailer";

import { translate, type Locale } from "@/lib/i18n";

import type { Payload } from "./push";

export const emailConfigured = () => Boolean(process.env.SMTP_URL && process.env.SMTP_FROM);

export const isEmail = (value: string) => value.length <= 254 && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+$/.test(value);

export const sendEmail = (to: string, { title, body, url }: Payload, locale: Locale = "en") => send(to, `${title}: ${body}`,
  `${title}: ${body}\n\n${url}\n\n${translate(locale, "Change these emails in Plenum under Settings, Alerts.")}\n`);

export const sendReset = (to: string, url: string, locale: Locale = "en") => send(to, translate(locale, "Reset your Plenum password"),
  `${translate(locale, "Set a new password with this link. It works once, for one hour.")}\n\n${url}\n\n${translate(locale, "If you did not ask for it, ignore this email.")}\n`);

export const sendConfirmation = (to: string, url: string, locale: Locale = "en") => send(to, translate(locale, "Confirm your Plenum email"),
  `${translate(locale, "Sign in to Plenum, then open this link to confirm the address. It works for one day.")}\n\n${url}\n\n${translate(locale, "If you have no Plenum account, ignore this email.")}\n`);

async function send(to: string, subject: string, text: string) {
  try {
    const transport = createTransport({
      url: process.env.SMTP_URL, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    });
    await transport.sendMail({ from: process.env.SMTP_FROM, to, subject, text });
    return true;
  } catch (error) {
    console.error("Could not send an email:", (error as Error).message);
    return false;
  }
}
