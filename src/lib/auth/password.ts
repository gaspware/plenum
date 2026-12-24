import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

export const MIN_PASSWORD = 12;
export const validPassword = (value: unknown): value is string =>
  typeof value === "string" && value.length >= MIN_PASSWORD && value.length <= 200;

export function normalizeEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } satisfies ScryptOptions;

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, COST, (error, key) => (error ? reject(error) : resolve(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("base64url")}.${(await derive(password, salt)).toString("base64url")}`;
}

const DUMMY = `${"A".repeat(22)}.${"A".repeat(43)}`;

/** A missing hash takes as long as a wrong password, so timing does not tell which emails exist. */
export async function verifyPassword(password: string, stored: string | null | undefined) {
  const [salt, key] = (stored ?? DUMMY).split(".");
  const actual = await derive(password.slice(0, 200), Buffer.from(salt, "base64url"));
  return timingSafeEqual(actual, Buffer.from(key, "base64url")) && Boolean(stored);
}
