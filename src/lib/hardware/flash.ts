/// <reference types="w3c-web-serial" />
/**
 * Writes firmware to a board on the user's own computer, over Web Serial. Runs in the browser only.
 * ESP32 boards through Espressif's esptool-js; classic Arduino boards (Uno, Nano) through their STK500 bootloader.
 * The file comes from the sandbox: it only ever reaches the port the user picked.
 */
import { boardFor, pages, parseHex } from "./firmware";
import { msg } from "@/lib/i18n";

export type Progress = (message: string) => void;

/** Only merged ESP images hold everything from address 0; of the AVR files, the one without a bootloader. */
export const flashable = (path: string) =>
  path.endsWith(".merged.bin") || (path.endsWith(".hex") && !path.endsWith(".with_bootloader.hex"));

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function flashEsp(port: SerialPort, data: Uint8Array, progress: Progress) {
  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port);
  try {
    const loader = new ESPLoader({ transport, baudrate: 460800 });
    progress("Connecting. If nothing happens, hold the BOOT button on the board.");
    const chip = await loader.main();
    if (!espImageFits(data, loader.chip.IMAGE_CHIP_ID)) throw new Error(msg(`This firmware was built for another chip, not ${chip}.`));
    await loader.writeFlash({
      fileArray: [{ data, address: 0 }],
      flashMode: "keep", flashFreq: "keep", flashSize: "keep", eraseAll: false, compress: true,
      reportProgress: (_, written, total) => progress(`Writing to ${chip}: ${Math.round((written / total) * 100)} %`),
    });
    await loader.after("hard_reset");
  } finally {
    await transport.disconnect().catch(() => {});
  }
}

/** The bootloader starts at 0x0 or, on the first ESP32 and the S2, at 0x1000; its header names the chip. */
export function espImageFits(data: Uint8Array, chipId: number | undefined) {
  const at = [0, 0x1000, 0x2000].find((offset) => data[offset] === 0xe9);
  if (at === undefined) throw new Error(msg("This is not an ESP firmware image."));
  return (data[at + 12] | (data[at + 13] << 8)) === chipId;
}

/** One STK500v1 session at one speed. */
async function stk500(port: SerialPort, baudRate: number) {
  await port.open({ baudRate });
  const reader = port.readable!.getReader();
  const writer = port.writable!.getWriter();
  let buffered: number[] = [];
  let pending: ReturnType<typeof reader.read> | undefined;

  async function close() {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    writer.releaseLock();
    await port.close();
  }

  async function read(length: number, ms: number) {
    const end = Date.now() + ms;
    while (buffered.length < length) {
      // A read that timed out is still waiting, and gets the next bytes.
      pending ??= reader.read();
      const result = await Promise.race([pending, wait(Math.max(end - Date.now(), 0)).then(() => null)]);
      if (!result) throw new Error(msg("The board does not answer."));
      pending = undefined;
      if (result.done) throw new Error(msg("The board was disconnected."));
      buffered.push(...result.value);
    }
    return buffered.splice(0, length);
  }

  /** Sends a command and returns the `length` bytes between "in sync" and "ok". */
  async function command(bytes: ArrayLike<number>, length = 0, ms = 1_000) {
    await writer.write(new Uint8Array([...Array.from(bytes), 0x20]));
    const answer = await read(length + 2, ms);
    if (answer[0] !== 0x14 || answer[length + 1] !== 0x10) throw new Error(msg("The board answered with an error."));
    return answer.slice(1, -1);
  }

  async function sync() {
    // Pulsing DTR resets the board, which starts its bootloader.
    await port.setSignals({ dataTerminalReady: false, requestToSend: false });
    await wait(250);
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    await wait(50);
    for (let attempt = 0; attempt < 6; attempt++) {
      buffered = [];
      try {
        await command([0x30], 0, 200);
        return true;
      } catch {}
    }
    return false;
  }

  return { command, sync, close };
}

async function flashAvr(port: SerialPort, image: Uint8Array, progress: Progress) {
  progress("Connecting.");
  // New boards use 115200 baud, Nanos with the old bootloader 57600.
  for (const baudRate of [115200, 57600]) {
    const board = await stk500(port, baudRate);
    try {
      if (!(await board.sync())) continue;
      const { page } = boardFor(await board.command([0x75], 3), image.length);
      await board.command([0x50]);
      const all = pages(image, page);
      for (const [i, { address, data }] of all.entries()) {
        const word = address >> 1;
        const size = [data.length >> 8, data.length & 0xff];
        await board.command([0x55, word & 0xff, word >> 8]);
        await board.command([0x64, ...size, 0x46, ...data]);
        const written = await board.command([0x74, ...size, 0x46], data.length);
        if (written.some((byte, at) => byte !== data[at])) throw new Error(msg("The board did not keep what was written."));
        progress(`Writing: ${Math.round(((i + 1) / all.length) * 100)} %`);
      }
      await board.command([0x51]);
      return;
    } finally {
      await board.close();
    }
  }
  throw new Error(msg("The board does not answer. Only Uno and Nano style boards can be flashed with a .hex file."));
}

/** `port` comes from the browser's own chooser, opened by the user's click. */
export async function flash(port: SerialPort, path: string, data: Uint8Array, progress: Progress) {
  if (path.endsWith(".hex")) await flashAvr(port, parseHex(new TextDecoder().decode(data)), progress);
  else await flashEsp(port, data, progress);
  progress("Done. The board has restarted.");
}
