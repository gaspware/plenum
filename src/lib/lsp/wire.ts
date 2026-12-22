/** The language server protocol's framing over a stream. */
export function frame(message: object) {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

/** A message this large is not an answer to anything the editor asks. */
const MAX_MESSAGE = 16 * 1024 * 1024;

/** Returns a sink for output chunks that calls `onMessage` for each complete message. */
export function reader(onMessage: (message: Record<string, unknown>) => void, onBroken: () => void) {
  let pending = Buffer.alloc(0);
  return (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      const header = pending.indexOf("\r\n\r\n");
      if (header < 0) return pending.length > MAX_MESSAGE ? onBroken() : undefined;
      const length = Number(/content-length: *(\d+)/i.exec(pending.subarray(0, header).toString())?.[1]);
      if (!(length <= MAX_MESSAGE)) return onBroken();
      if (pending.length < header + 4 + length) return;
      const body = pending.subarray(header + 4, header + 4 + length);
      pending = pending.subarray(header + 4 + length);
      try {
        onMessage(JSON.parse(body.toString()));
      } catch {
        return onBroken();
      }
    }
  };
}
