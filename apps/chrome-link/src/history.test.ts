// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { MAX_QUEUED, NOTHING_QUEUED, queueForgotten, queueTold, queueVisited } from "./history.ts";

describe("the history's queue while the app is not reached", () => {
  it("keeps the pages visited and removed, a page visited again no longer removed", () => {
    let queue = queueVisited(NOTHING_QUEUED, "https://a.example/");
    queue = queueForgotten(queue, ["https://a.example/", "https://b.example/"], false);
    expect(queue).toEqual({
      whole: false,
      urls: [],
      forgotten: ["https://a.example/", "https://b.example/"],
    });
    queue = queueVisited(queue, "https://b.example/");
    expect(queue).toEqual({
      whole: false,
      urls: ["https://b.example/"],
      forgotten: ["https://a.example/"],
    });
  });

  it("reads the whole history again past what it keeps, or once all of it was removed", () => {
    let queue = NOTHING_QUEUED;
    for (let page = 0; page <= MAX_QUEUED; page++)
      queue = queueVisited(queue, `https://example.com/${page}`);
    expect(queue.whole).toBe(true);
    expect(queueForgotten(NOTHING_QUEUED, [], true).whole).toBe(true);
  });

  it("keeps what came while the app was told the rest", () => {
    const told = queueVisited(NOTHING_QUEUED, "https://a.example/");
    const meanwhile = queueVisited(told, "https://b.example/");
    expect(queueTold(meanwhile, told)).toEqual({
      whole: false,
      urls: ["https://b.example/"],
      forgotten: [],
    });
    // A whole asked for while the queue was told stays asked for.
    const whole = queueForgotten(told, [], true);
    expect(queueTold(whole, told).whole).toBe(true);
  });
});
