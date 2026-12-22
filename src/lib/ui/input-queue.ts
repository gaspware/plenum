const MAX_PART = 16_000;

/**
 * Sends typed input in order: one request at a time, with what was typed meanwhile in the next.
 * When a request fails, what is waiting is dropped rather than typed later out of context.
 */
export function createInputQueue(send: (data: string) => Promise<boolean>) {
  let waiting = "";
  let sending = false;

  async function flush() {
    sending = true;
    while (waiting) {
      let length = Math.min(waiting.length, MAX_PART);
      // A character outside the basic plane is two code units, which must travel together.
      const last = waiting.charCodeAt(length - 1);
      if (length < waiting.length && last >= 0xd800 && last < 0xdc00) length--;
      const part = waiting.slice(0, length);
      waiting = waiting.slice(length);
      if (!(await send(part).catch(() => false))) waiting = "";
    }
    sending = false;
  }

  return (data: string) => {
    waiting += data;
    if (!sending) void flush();
  };
}
