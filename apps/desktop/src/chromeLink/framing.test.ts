// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { frame, makeFrameReader } from "./framing.ts";

const join = (...parts: ReadonlyArray<Uint8Array>) => {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
};

describe("native messaging frames", () => {
  it("reads messages however the bytes are split", () => {
    const bytes = join(
      frame({ _tag: "hello", site: "x.test" }),
      frame({ _tag: "written", call: 7 }),
    );
    const reader = makeFrameReader(1024);
    const read: Array<unknown> = [];
    for (let at = 0; at < bytes.length; at += 3)
      read.push(...reader.push(bytes.subarray(at, at + 3)).messages);
    expect(read).toEqual([
      { _tag: "hello", site: "x.test" },
      { _tag: "written", call: 7 },
    ]);
  });

  it("reads the length in little-endian order, as the browser writes it", () => {
    const framed = frame({ word: "é" });
    expect([...framed.subarray(0, 4)]).toEqual([13, 0, 0, 0]);
  });

  it("stops at a frame longer than allowed, before its bytes arrive", () => {
    const reader = makeFrameReader(16);
    const bytes = frame({ value: "a".repeat(64) });
    expect(reader.push(bytes.subarray(0, 4))).toEqual({ messages: [], fault: "tooLarge" });
    expect(reader.push(frame({})).fault).toBe("tooLarge");
  });

  it("stops at a frame that is not JSON, keeping the messages before it", () => {
    const reader = makeFrameReader(1024);
    const broken = new Uint8Array([3, 0, 0, 0, 0x7b, 0x7b, 0x7b]);
    expect(reader.push(join(frame({ first: true }), broken))).toEqual({
      messages: [{ first: true }],
      fault: "notJson",
    });
  });
});
