import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { msg } from "@/lib/i18n";

function key() {
  const secret = process.env.APP_ENCRYPTION_KEY;
  if (!secret || secret.length < 32) throw new Error(msg("APP_ENCRYPTION_KEY must be at least 32 characters"));
  return createHash("sha256").update(secret).digest();
}

/** AES-256-GCM. `purpose` is authenticated, so a value cannot be reused in another place. */
export function encrypt(plaintext: string, purpose: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(purpose));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function decrypt(value: string, purpose: string) {
  const raw = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12), { authTagLength: 16 })
    .setAAD(Buffer.from(purpose))
    .setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
