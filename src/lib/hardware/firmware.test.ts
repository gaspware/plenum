import { describe, expect, it } from "vitest";

import { boardFor, pages, parseHex } from "./firmware";
import { espImageFits, flash, flashable } from "./flash";

describe("firmware", () => {
  it("reads Intel HEX and pages it", () => {
    const image = parseHex(":0400000001020304F2\n:02000600AABB93\n:00000001FF\n");
    expect([...image]).toEqual([1, 2, 3, 4, 0xff, 0xff, 0xaa, 0xbb]);
    expect(pages(image, 4).map((p) => p.address)).toEqual([0, 4]);
    expect(() => parseHex(":0400000001020304F3")).toThrow("not a valid");
  });

  it("refuses the wrong chip or too much firmware", () => {
    expect(boardFor([0x1e, 0x95, 0x0f], 1000).page).toBe(128);
    expect(() => boardFor([0x1e, 0x98, 0x01], 10)).toThrow("not supported");
    expect(() => boardFor([0x1e, 0x94, 0x06], 20_000)).toThrow("larger");
    const image = new Uint8Array(0x1010);
    image.set([0xe9], 0x1000);
    image[0x1000 + 12] = 9;
    expect(espImageFits(image, 9)).toBe(true);
    expect(espImageFits(image, 0)).toBe(false);
  });

  it("offers only files that can be written from address 0", () => {
    expect(["a.ino.merged.bin", "a.ino.hex", "a.ino.bin", "a.ino.with_bootloader.hex"].filter(flashable))
      .toEqual(["a.ino.merged.bin", "a.ino.hex"]);
  });
});

/** An ATmega328P behind its bootloader: answers STK500v1 over a fake serial port. */
function fakeUno() {
  const memory = new Uint8Array(32 * 1024).fill(0xff);
  let reply: ReadableStreamDefaultController<Uint8Array>;
  let word = 0;
  const port = {
    open: async () => {
      port.readable = new ReadableStream({ start: (controller) => void (reply = controller) });
    },
    close: async () => {},
    setSignals: async () => {},
    readable: null as ReadableStream<Uint8Array> | null,
    writable: new WritableStream<Uint8Array>({
      write([command, ...rest]) {
        let data: number[] = [];
        if (command === 0x75) data = [0x1e, 0x95, 0x0f];
        if (command === 0x55) word = rest[0] | (rest[1] << 8);
        if (command === 0x64) memory.set(rest.slice(3, -1), word * 2);
        if (command === 0x74) data = [...memory.subarray(word * 2, word * 2 + ((rest[0] << 8) | rest[1]))];
        reply.enqueue(new Uint8Array([0x14, ...data, 0x10]));
      },
    }),
  };
  return { port: port as unknown as Parameters<typeof flash>[0], memory };
}

describe("flash", () => {
  it("writes a .hex file through the bootloader", async () => {
    const { port, memory } = fakeUno();
    const messages: string[] = [];
    await flash(port, "a.ino.hex", new TextEncoder().encode(":0400800001020304" + "72\n:00000001FF\n"), (m) => messages.push(m));
    expect([...memory.subarray(126, 133)]).toEqual([0xff, 0xff, 1, 2, 3, 4, 0xff]);
    expect(messages.at(-1)).toContain("Done");
  });
});
