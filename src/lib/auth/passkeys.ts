import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { passkeys, users } from "@/db/schema";
import { appUrl } from "@/lib/config";
import { decrypt, encrypt } from "@/lib/crypto";

import type { User } from "./access";
import { hostCookie } from "./session";

export const CHALLENGE_COOKIE = hostCookie("plenum_passkey");
export const CHALLENGE_SECONDS = 5 * 60;

const site = () => ({ rpID: appUrl("/").hostname, origin: appUrl("/").origin });

/** `purpose` keeps a registration challenge from answering a sign-in, and the reverse. */
export const sealChallenge = (challenge: string, purpose: string) =>
  encrypt(JSON.stringify({ challenge, expires: Date.now() + CHALLENGE_SECONDS * 1000 }), `passkey:${purpose}`);

export function openChallenge(cookie: string | undefined, purpose: string) {
  if (!cookie) return null;
  try {
    const { challenge, expires } = JSON.parse(decrypt(cookie, `passkey:${purpose}`));
    return expires > Date.now() ? (challenge as string) : null;
  } catch {
    return null;
  }
}

export async function registrationOptions(db: Db, user: User) {
  const existing = await db.select().from(passkeys).where(eq(passkeys.userId, user.id));
  return generateRegistrationOptions({
    rpName: "Plenum",
    rpID: site().rpID,
    userID: new TextEncoder().encode(user.id),
    userName: user.email ?? user.login,
    userDisplayName: user.login,
    excludeCredentials: existing.map((key) => ({ id: key.id, transports: key.transports as AuthenticatorTransport[] })),
    // Stored on the device, so signing in needs no username; verified, so it counts as two factors.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
}

export async function register(db: Db, user: User, response: RegistrationResponseJSON, challenge: string, name: string) {
  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response, expectedChallenge: challenge, expectedOrigin: site().origin, expectedRPID: site().rpID,
  });
  if (!verified) return false;
  const { credential } = registrationInfo;
  await db.insert(passkeys).values({
    id: credential.id, userId: user.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter, transports: credential.transports, name: name.slice(0, 60) || "Passkey",
  });
  return true;
}

export const authenticationOptions = () =>
  generateAuthenticationOptions({ rpID: site().rpID, userVerification: "required" });

/** The owner of the passkey that signed the challenge, or null. */
export async function authenticate(db: Db, response: AuthenticationResponseJSON, challenge: string) {
  const [row] = await db.select({ key: passkeys, user: users }).from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId)).where(eq(passkeys.id, String(response.id)));
  if (!row) return null;
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response, expectedChallenge: challenge, expectedOrigin: site().origin, expectedRPID: site().rpID,
    credential: { id: row.key.id, publicKey: Buffer.from(row.key.publicKey, "base64url"), counter: row.key.counter },
  });
  if (!verified) return null;
  await db.update(passkeys).set({ counter: authenticationInfo.newCounter, lastUsedAt: new Date() })
    .where(eq(passkeys.id, row.key.id));
  return row.user;
}
