/** The signed-in user's own password, two-factor and passkeys. */
import { and, eq, ne } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { toDataURL } from "qrcode";

import { getDb } from "@/db";
import { apiTokens, invites, passkeys, sessions, users } from "@/db/schema";
import { emailConfigured, sendConfirmation } from "@/lib/alerts/email";
import { getLocale } from "@/lib/i18n/server";
import type { User } from "@/lib/auth/access";
import { getCurrentUser } from "@/lib/auth/current-user";
import { confirmEmail, emailToken } from "@/lib/auth/email-verify";
import { CHALLENGE_COOKIE, CHALLENGE_SECONDS, openChallenge, register, registrationOptions, sealChallenge } from "@/lib/auth/passkeys";
import { hashPassword, MIN_PASSWORD, normalizeEmail, validPassword, verifyPassword } from "@/lib/auth/password";
import { mayTry } from "@/lib/auth/rate-limit";
import { cookieOptions, createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { hashCode, matchingStep, newRecoveryCodes, newSecret, otpauthUrl } from "@/lib/auth/totp";
import { secretPurpose, spendSecondFactor } from "@/lib/auth/two-factor";
import { signInWays } from "@/lib/auth/ways";
import { appUrl } from "@/lib/config";
import { decrypt, encrypt } from "@/lib/crypto";
import { msg } from "@/lib/i18n";

const refuse = (message: string, status = 400) => new Response(message, { status });

/** A stolen session alone must not add a way in, so an account with a password asks for it. */
async function confirmed(user: User, password: unknown) {
  if (!user.passwordHash) return true;
  return mayTry(`confirm:${user.id}`) && verifyPassword(String(password ?? ""), user.passwordHash);
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return refuse("Forbidden", 403);
  const body = await request.json();
  const db = getDb();
  const self = eq(users.id, user.id);
  const wrong = () => refuse(msg("Enter your current password."), 403);

  switch (body.action) {
    case "password": {
      const email = normalizeEmail(body.email);
      if (!email) return refuse(msg("Enter an email address."));
      if (!validPassword(body.next)) return refuse(msg(`Use at least ${MIN_PASSWORD} characters.`));
      if (!(await confirmed(user, body.password))) return wrong();
      const [taken] = await db.select().from(users).where(and(eq(users.email, email), ne(users.id, user.id)));
      if (taken) return refuse(msg("Another account uses that email."));
      const changed = email !== user.email;
      await db.update(users)
        .set({ email, passwordHash: await hashPassword(body.next), ...(changed && { emailVerifiedAt: null }) }).where(self);
      // Signs out every other session. A changed password also ends the API tokens, which may have leaked with it.
      if (user.passwordHash) await db.delete(apiTokens).where(eq(apiTokens.userId, user.id));
      await db.delete(sessions).where(eq(sessions.userId, user.id));
      await db.delete(invites).where(eq(invites.userId, user.id));
      const response = NextResponse.json({});
      response.cookies.set(SESSION_COOKIE, await createSession(db, user.id), cookieOptions());
      return response;
    }
    case "email-send": {
      if (!user.email || !emailConfigured()) return refuse(msg("This server cannot send that email."));
      if (!mayTry(`verify:${user.id}`, 3)) return refuse(msg("Too many tries. Wait a few minutes."), 429);
      const link = appUrl(`/settings/security?confirm=${emailToken(user.id, user.email)}`).href;
      if (!(await sendConfirmation(user.email, link, await getLocale()))) return refuse(msg("The email could not be sent. Ask the server's owner to confirm it."), 502);
      return NextResponse.json({});
    }
    case "email-confirm": {
      if (!(await confirmEmail(db, user, String(body.token ?? "")))) return refuse(msg("That link is old or for another account."));
      return NextResponse.json({});
    }
    case "totp-start": {
      if (user.totpEnabledAt) return refuse(msg("Two-factor is already on."));
      if (!(await confirmed(user, body.password))) return wrong();
      const secret = newSecret();
      await db.update(users).set({ totpSecret: encrypt(secret, secretPurpose(user.id)) }).where(self);
      return NextResponse.json({ secret, qr: await toDataURL(otpauthUrl(secret, user.email ?? user.login)) });
    }
    case "totp-confirm": {
      if (user.totpEnabledAt || !user.totpSecret) return refuse("Start again.");
      const step = matchingStep(decrypt(user.totpSecret, secretPurpose(user.id)), String(body.code ?? ""), null);
      if (step === null) return refuse(msg("That code is not right."));
      const codes = newRecoveryCodes();
      await db.update(users)
        .set({ totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: codes.map(hashCode) }).where(self);
      return NextResponse.json({ codes });
    }
    case "totp-disable": {
      if (!mayTry(`code:${user.id}`)) return refuse(msg("Too many tries. Wait a few minutes."), 429);
      if (!(await spendSecondFactor(db, user.id, String(body.code ?? "")))) return refuse(msg("That code is not right."));
      await db.update(users)
        .set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null, recoveryCodes: null }).where(self);
      return NextResponse.json({});
    }
    case "passkey-options": {
      if (!(await confirmed(user, body.password))) return wrong();
      const options = await registrationOptions(db, user);
      const response = NextResponse.json(options);
      response.cookies.set(CHALLENGE_COOKIE, sealChallenge(options.challenge, user.id), cookieOptions(CHALLENGE_SECONDS));
      return response;
    }
    case "passkey-add": {
      const challenge = openChallenge(request.cookies.get(CHALLENGE_COOKIE)?.value, user.id);
      const added = challenge && (await register(db, user, body.response, challenge, String(body.name ?? "")).catch(() => false));
      if (!added) return refuse(msg("The passkey could not be added."));
      const response = NextResponse.json({});
      response.cookies.set(CHALLENGE_COOKIE, "", cookieOptions(0));
      return response;
    }
    case "passkey-remove": {
      if ((await signInWays(db, user)) <= 1) return refuse(msg("This is your only way to sign in."));
      await db.delete(passkeys).where(and(eq(passkeys.id, String(body.id)), eq(passkeys.userId, user.id)));
      return NextResponse.json({});
    }
    default:
      return refuse("Unknown action.");
  }
}
