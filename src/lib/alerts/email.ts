/** Email, only when the operator sets SMTP_URL. */
import { createTransport } from "nodemailer";

import type { Payload } from "./push";

export const emailConfigured = () => Boolean(process.env.SMTP_URL && process.env.SMTP_FROM);

export const isEmail = (value: string) => value.length <= 254 && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+$/.test(value);

export const sendEmail = (to: string, { title, body, url }: Payload) => send(to, `${title}: ${body}`,
  `${title}: ${body}\n\n${url}\n\nChange these emails in Plenum under Settings, Alerts.\n`);

export const sendReset = (to: string, url: string) => send(to, "Reset your Plenum password",
  `Set a new password with this link. It works once, for one hour.\n\n${url}\n\nIf you did not ask for it, ignore this email.\n`);

export const sendConfirmation = (to: string, url: string) => send(to, "Confirm your Plenum email",
  `Sign in to Plenum, then open this link to confirm the address. It works for one day.\n\n${url}\n\nIf you have no Plenum account, ignore this email.\n`);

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
