import { getDb } from "@/db";
import { clientAddress, mayTry } from "@/lib/auth/rate-limit";
import { findKey, MAX_BODY, PER_KEY, record, ReportError } from "@/lib/reports";
import { autoFix } from "@/lib/reports/fix";

/** Public: the user's apps send reports here, from any origin. The key in the body says which project. */
const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};
const answer = (status: number, message: string) => new Response(message, { status, headers });

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}

/** The body as text, or null once it is over the limit. */
async function read(request: Request) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (request.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(request: Request) {
  const address = clientAddress(request.headers);
  if (address && !mayTry(`report-from:${address}`, PER_KEY * 2)) return answer(429, "Too many reports.");
  const text = await read(request);
  if (text === null) return answer(413, "The report is too large.");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(400, "Send JSON.");
  }
  const db = getDb();
  const key = await findKey(db, body?.key);
  if (!key) return answer(401, "Unknown or revoked key.");
  if (!mayTry(`report:${key.id}`, PER_KEY)) return answer(429, "Too many reports.");
  try {
    const stored = await record(db, key, body);
    if (!stored) return answer(429, "This project holds too many reports. Dismiss some in Plenum.");
    // Not waited for: the sender learns nothing about the project's runs.
    if (stored.created && key.autoFix) {
      void autoFix(stored.report).catch((e: Error) => console.error("Report run failed:", e.message));
    }
  } catch (error) {
    if (error instanceof ReportError) return answer(400, error.message);
    throw error;
  }
  return answer(202, "Received.");
}
