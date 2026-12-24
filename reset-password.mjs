// Prints a one-time password reset link: node reset-password.mjs [email]. Without an email, the owner's.
// Running it takes a shell in the web container. Mirrors src/lib/auth/accounts.ts.
import { createHash, randomBytes } from "node:crypto";

import pg from "pg";

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const email = process.argv[2]?.trim().toLowerCase();
const { rows: [user] } = await db.query(
  email ? "select id, email from users where email = $1" : "select id, email from users where role = 'owner'",
  email ? [email] : [],
);
if (!user?.email) {
  console.error(email ? `No account uses ${email}.`
    : "The owner has no email address. Sign in with your code host and add one under Settings > Security.");
  process.exitCode = 1;
} else {
  const token = `reset.${randomBytes(32).toString("base64url")}`;
  await db.query("delete from invites where email = $1", [user.email]);
  await db.query(
    "insert into invites (token_hash, email, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')",
    [createHash("sha256").update(token).digest("base64url"), user.email, user.id],
  );
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  console.log(`Set a new password for ${user.email} within an hour:\n${base}/invite/${token}`);
}
await db.end();
