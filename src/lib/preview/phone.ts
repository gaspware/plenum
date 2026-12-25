/**
 * Opening an Expo app on a phone. Expo Go has no Plenum cookie, so the QR code carries a key that lets
 * the phone's address reach that one app for a few hours. Browsers are never let in this way.
 */
import type { IncomingMessage } from "node:http";

import { decrypt, encrypt } from "@/lib/crypto";

import type { Grant } from "./ticket";

export const PHONE_PARAM = "plenum";
export const PHONE_SECONDS = 4 * 60 * 60;

export function phoneKey({ session, projectId, workspace }: Grant, now = Date.now()) {
  return encrypt(JSON.stringify({ session, projectId, workspace, expires: now + PHONE_SECONDS * 1000 }), "preview-phone");
}

export function readPhoneKey(key: string, now = Date.now()) {
  try {
    const value = JSON.parse(decrypt(key, "preview-phone")) as Grant & { expires: number };
    return value.expires > now ? value : null;
  } catch {
    return null;
  }
}

/** The link the phone opens in Expo Go. */
export function phoneUrl(origin: string, key: string) {
  const url = new URL(origin);
  return `${url.protocol === "https:" ? "exps" : "exp"}://${url.host}/?${PHONE_PARAM}=${encodeURIComponent(key)}`;
}

const PRIVATE = /^(::1$|::ffff:(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\.|10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd])/i;

/** The last forwarded address, believed only when a reverse proxy on a private network connected. */
export function phoneAddress(req: IncomingMessage) {
  const direct = req.socket.remoteAddress ?? "";
  const forwarded = [req.headers["x-forwarded-for"]].flat().join(",").split(",").at(-1)?.trim();
  return (PRIVATE.test(direct) && forwarded) || direct;
}

/** Which key each address showed. Lost on a restart: the phone then scans again. */
export function pairings() {
  const known = new Map<string, string>();
  return (req: IncomingMessage, origin: string) => {
    // What a browser sends. A web page must not use a paired address.
    if (req.headers["sec-fetch-site"] || (req.headers.origin && req.headers.origin !== origin)) return null;
    const url = new URL(req.url ?? "/", "http://preview");
    const address = phoneAddress(req);
    const offered = url.searchParams.get(PHONE_PARAM);
    if (offered && readPhoneKey(offered)) {
      for (const [other, key] of known) if (!readPhoneKey(key)) known.delete(other);
      known.set(address, offered);
    }
    const key = known.get(address);
    return key ? readPhoneKey(key) : null;
  };
}
