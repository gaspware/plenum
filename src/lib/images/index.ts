/** Images attached to chat messages: checked, stored, and referred to from the model history. */
import type { TextPart } from "ai";
import { and, eq, inArray } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, messageImages } from "@/db/schema";

import { MAX_IMAGE_BYTES, MAX_IMAGES, type ImageInfo } from "./shared";

export type Upload = { name: string; mediaType: "image/png" | "image/jpeg"; data: string; width: number; height: number };
export type Attachment = Upload & { id: string };

/** Type and size come from the bytes, never from the client. */
function inspect(bytes: Buffer): Pick<Upload, "mediaType" | "width" | "height"> | null {
  if (bytes.length > 24 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    return { mediaType: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    // Start-of-frame markers; the others in this range hold tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { mediaType: "image/jpeg", height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
  }
  return null;
}

/** The `images` field of a request. Null if any of it is not an acceptable image. */
export function parseUploads(value: unknown): Upload[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_IMAGES) return null;
  const uploads: Upload[] = [];
  for (const item of value) {
    const { name, data } = (item ?? {}) as { name?: unknown; data?: unknown };
    if (typeof data !== "string" || data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) return null;
    const bytes = Buffer.from(data, "base64");
    const found = inspect(bytes);
    if (!found || !found.width || !found.height || found.width > 4096 || found.height > 4096) return null;
    const label = typeof name === "string" ? name.replace(/[\s[\]]+/g, " ").trim().slice(0, 100) : "";
    uploads.push({ ...found, name: label || "image", data: bytes.toString("base64") });
  }
  return uploads;
}

export async function saveImages(db: Db, conversationId: string, uploads: Upload[]): Promise<Attachment[]> {
  const saved: Attachment[] = [];
  for (const upload of uploads) {
    const [{ id }] = await db.insert(messageImages).values({ conversationId, ...upload }).returning({ id: messageImages.id });
    saved.push({ ...upload, id });
  }
  return saved;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Earlier images of this conversation, in the order asked for. Unknown ids are left out. */
export async function findImages(db: Db, conversationId: string, ids: string[]): Promise<Attachment[]> {
  const valid = ids.filter((id) => UUID.test(id));
  if (!valid.length) return [];
  const rows = await db.select().from(messageImages)
    .where(and(eq(messageImages.conversationId, conversationId), inArray(messageImages.id, valid)));
  return valid.flatMap((id) => rows.filter((row) => row.id === id)) as Attachment[];
}

export async function findProjectImage(db: Db, projectId: string, id: string) {
  if (!UUID.test(id)) return undefined;
  const [row] = await db.select({ data: messageImages.data, mediaType: messageImages.mediaType }).from(messageImages)
    .innerJoin(conversations, eq(messageImages.conversationId, conversations.id))
    .where(and(eq(messageImages.id, id), eq(conversations.projectId, projectId)));
  return row;
}

export const imageInfo = ({ id, name, width, height }: Attachment): ImageInfo => ({ id, name, width, height });

/**
 * What the history stores in place of an image. callAgent swaps in the pixels during the run the image
 * was attached to; later runs send only this text, so an image is not paid for again and again.
 */
export const imageReference = ({ id, name, width, height }: Attachment): TextPart => ({
  type: "text",
  text: `[Image "${name}", ${width}×${height}. Its pixels are only sent during the run it was attached to.]`,
  providerOptions: { plenum: { imageId: id } },
});
