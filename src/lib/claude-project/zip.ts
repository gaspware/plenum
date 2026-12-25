/** A small ZIP reader, for stored and deflated entries, with limits against archive bombs. */
import { inflateRawSync } from "node:zlib";
import { msg } from "@/lib/i18n";

export class ZipError extends Error {}

export type ZipEntry = { name: string; data: Buffer };

/** Entries larger than `maxEntry`, and those past `maxEntries` or `maxTotal`, are left out. */
export function unzip(zip: Buffer, { maxEntry, maxTotal, maxEntries }: { maxEntry: number; maxTotal: number; maxEntries: number }) {
  const bad = () => new ZipError(msg("That is not a ZIP file Plenum can read."));
  // The end record is at the end, before a comment of at most 64 KB.
  const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0 || end + 22 > zip.length) throw bad();
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  let skipped = 0;
  let total = 0;
  try {
    for (let i = 0; i < count; i++) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw bad();
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const size = zip.readUInt32LE(at + 24);
      const nameLength = zip.readUInt16LE(at + 28);
      const local = zip.readUInt32LE(at + 42);
      const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      if (name.endsWith("/")) continue;
      if (entries.length >= maxEntries || size > maxEntry || total + size > maxTotal || (method !== 0 && method !== 8)) {
        skipped++;
        continue;
      }
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const raw = zip.subarray(start, start + packed);
      // The stated size is not trusted: inflating stops at the limit.
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: maxEntry });
      total += data.length;
      entries.push({ name, data });
    }
  } catch {
    throw bad();
  }
  return { entries, skipped };
}
