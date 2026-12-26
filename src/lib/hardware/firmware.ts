import { msg } from "@/lib/i18n";
/** Reading AVR firmware files. */
const MAX_FLASH = 32 * 1024;

/** Intel HEX to the bytes from address 0. Gaps are erased flash (0xff). */
export function parseHex(text: string): Uint8Array {
  const flash = new Uint8Array(MAX_FLASH).fill(0xff);
  let end = 0, base = 0;
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const bytes = /^:([0-9a-f]{2}){5,}$/i.test(line) ? line.slice(1).match(/../g)!.map((pair) => parseInt(pair, 16)) : [];
    const [count, high, low, type] = bytes;
    if (!bytes.length || bytes.length !== count + 5 || bytes.reduce((sum, b) => sum + b, 0) & 0xff) {
      throw new Error(msg("This is not a valid .hex file."));
    }
    const data = bytes.slice(4, -1);
    if (type === 1) break;
    if (type === 2) base = ((data[0] << 8) | data[1]) * 16;
    else if (type === 4) base = ((data[0] << 8) | data[1]) * 65536;
    else if (type === 0) {
      const address = base + ((high << 8) | low);
      if (address + count > MAX_FLASH) throw new Error(msg("The firmware is larger than the board's flash."));
      flash.set(data, address);
      end = Math.max(end, address + count);
    }
  }
  if (!end) throw new Error(msg("The .hex file is empty."));
  return flash.slice(0, end);
}

/** By the chip's signature. Each has a page size, and room left beside its bootloader. */
export function boardFor(signature: number[], size: number) {
  const chip = signature.map((b) => b.toString(16).padStart(2, "0")).join("");
  const board = { "1e950f": { page: 128, room: 32256 }, "1e9514": { page: 128, room: 32256 }, "1e9406": { page: 128, room: 15872 } }[chip];
  if (!board) throw new Error(msg(`This chip (${chip}) is not supported. Only ATmega328 and ATmega168 boards are.`));
  if (size > board.room) throw new Error(msg("The firmware is larger than the board's flash."));
  return board;
}

export function pages(image: Uint8Array, page: number) {
  return Array.from({ length: Math.ceil(image.length / page) }, (_, i) => ({
    address: i * page,
    data: image.subarray(i * page, (i + 1) * page),
  }));
}
