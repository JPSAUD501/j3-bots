// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { DOWNLOAD_ATTEMPTS, retryDelay } from "./download.ts";

const answered = (status: number) => ({ _tag: "answered", status }) as const;
const unreachable = { _tag: "unreachable" } as const;

/** The waits between attempts for a download that misses the same way every time. */
const waits = (miss: Parameters<typeof retryDelay>[0]) => {
  const all: Array<number> = [];
  for (let attempt = 1; ; attempt++) {
    const wait = retryDelay(miss, attempt);
    if (wait === null) return all;
    all.push(wait);
  }
};

describe("when a download is asked again", () => {
  it("asks again after a passing answer, waiting twice as long each time", () => {
    for (const miss of [answered(618), answered(503), answered(429), answered(408), unreachable]) {
      expect(waits(miss)).toEqual([1_000, 2_000, 4_000, 8_000]);
    }
    expect(waits(unreachable)).toHaveLength(DOWNLOAD_ATTEMPTS - 1);
  });

  it("gives up at once on an answer that would not change", () => {
    for (const status of [404, 403, 410, 400]) expect(retryDelay(answered(status), 1)).toBeNull();
  });
});
