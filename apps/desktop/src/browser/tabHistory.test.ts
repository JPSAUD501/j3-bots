// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import { historyFrom } from "./tabHistory.ts";

const page = (path: string, pageState?: string) => ({
  url: `https://example.com/${path}`,
  title: path,
  ...(pageState === undefined ? {} : { pageState }),
});

describe("a tab's pages to go back and forward to", () => {
  it("keeps six pages on each side of the one shown, as Chromium keeps a closed tab's", () => {
    const entries = Array.from({ length: 20 }, (_, at) => page(String(at)));
    const history = historyFrom(entries, 10);
    expect(history?.pages.map((each) => each.title)).toEqual([
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
      "11",
      "12",
      "13",
      "14",
      "15",
      "16",
    ]);
    expect(history?.index).toBe(6);
  });

  it("keeps the blank page a tab began on, leaves out pages a tab may not show, and a state too long to keep", () => {
    const long = "A".repeat(64 * 1024 + 1);
    const history = historyFrom(
      [
        { url: "about:blank", title: "" },
        { url: "file:///etc/passwd", title: "passwd" },
        page("one", "AAAA"),
        page("two", long),
      ],
      3,
    );
    expect(history).toEqual({
      pages: [
        { url: "about:blank", title: "" },
        { url: "https://example.com/one", title: "one", pageState: "AAAA" },
        { url: "https://example.com/two", title: "two" },
      ],
      index: 2,
    });
  });

  it("keeps nothing of a tab shown a page it may not show", () => {
    expect(historyFrom([page("one"), { url: "file:///etc/passwd", title: "" }], 1)).toBeNull();
    expect(historyFrom([], 0)).toBeNull();
  });
});
