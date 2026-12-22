/** Email alerts, only when the operator sets SMTP_URL. */
import { createTransport } from "nodemailer";

import type { Payload } from "./push";

export const emailConfigured = () => Boolean(process.env.SMTP_URL && process.env.SMTP_FROM);

export const isEmail = (value: string) => value.length <= 254 && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+$/.test(value);

export async function sendEmail(to: string, { title, body, url }: Payload) {
  try {
    const transport = createTransport({
      url: process.env.SMTP_URL, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM, to, subject: `${title}: ${body}`,
      text: `${title}: ${body}\n\n${url}\n\nChange these emails in Plenum under Settings, Alerts.\n`,
    });
    return true;
  } catch (error) {
    console.error("Could not send an email alert:", (error as Error).message);
    return false;
  }
}
