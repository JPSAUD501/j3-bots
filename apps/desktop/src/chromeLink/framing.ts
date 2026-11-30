// SPDX-License-Identifier: AGPL-3.0-or-later

// Native messaging's framing (decision 0141): each message is its length,
// four bytes in the computer's own byte order (little-endian on every
// computer the app runs on), then that many bytes of UTF-8 JSON. The host
// passes the browser's frames to the app as they came, so the app reads and
// writes them itself.

/** Why the frames from the extension stopped making sense. */
export type FrameFault = "tooLarge" | "notJson";

/** A message in its frame. */
export const frame = (message: unknown): Uint8Array => {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const framed = new Uint8Array(4 + body.length);
  new DataView(framed.buffer).setUint32(0, body.length, true);
  framed.set(body, 4);
  return framed;
};

/**
 * Reads frames from bytes as they arrive, however they are split: `push`
 * gives the messages that are whole now, or a fault, after which nothing
 * more is read. A frame longer than `largest` bytes is a fault.
 */
export const makeFrameReader = (largest: number) => {
  let held = new Uint8Array(0);
  let fault: FrameFault | undefined;
  const decoder = new TextDecoder("utf-8", { fatal: true });

  const push = (
    chunk: Uint8Array,
  ): { readonly messages: ReadonlyArray<unknown>; readonly fault?: FrameFault } => {
    if (fault !== undefined) return { messages: [], fault };
    const joined = new Uint8Array(held.length + chunk.length);
    joined.set(held, 0);
    joined.set(chunk, held.length);
    const messages: Array<unknown> = [];
    let at = 0;
    while (joined.length - at >= 4) {
      const length = new DataView(joined.buffer, at, 4).getUint32(0, true);
      if (length > largest) {
        fault = "tooLarge";
        break;
      }
      if (joined.length - at - 4 < length) break;
      try {
        messages.push(JSON.parse(decoder.decode(joined.subarray(at + 4, at + 4 + length))));
      } catch {
        fault = "notJson";
        break;
      }
      at += 4 + length;
    }
    held = fault === undefined ? joined.slice(at) : new Uint8Array(0);
    return fault === undefined ? { messages } : { messages, fault };
  };

  return { push };
};
