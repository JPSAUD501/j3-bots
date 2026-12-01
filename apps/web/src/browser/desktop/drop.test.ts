// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { droppedInput, dropsInto, opensDropped } from "./drop";

/** A drop that carries `data`, by type. */
const carrying = (data: Readonly<Record<string, string>>) => ({
  getData: (type: string) => data[type] ?? "",
});

describe("what a drop on the browser opens", () => {
  it("opens a dragged link, the first of a list, before its text", () => {
    const link = carrying({
      "text/uri-list": "# a comment\r\nhttps://example.com/a\r\nhttps://example.com/b",
      "text/plain": "Example A",
    });
    expect(droppedInput(link)).toBe("https://example.com/a");
  });

  it("opens dropped words on one line, to search for them", () => {
    const words = carrying({ "text/plain": "  garden\n  tools\tnear me " });
    expect(droppedInput(words)).toBe("garden tools near me");
    expect(droppedInput(carrying({ "text/plain": " \n " }))).toBeNull();
  });

  it("drops a link too long to open, and cuts words too long", () => {
    const long = `https://example.com/${"a".repeat(8192)}`;
    expect(droppedInput(carrying({ "text/uri-list": long, "text/plain": long }))).toBeNull();
    expect(droppedInput(carrying({ "text/plain": "a".repeat(9000) }))).toHaveLength(8192);
  });

  it("takes links and text, and no file", () => {
    expect(opensDropped(["text/uri-list", "text/plain", "text/html"])).toBe(true);
    expect(opensDropped(["text/plain"])).toBe(true);
    expect(opensDropped(["Files", "text/uri-list"])).toBe(false);
    expect(opensDropped(["text/html"])).toBe(false);
  });
});

describe("where a drop on a tab goes", () => {
  it("goes into the tab over its middle half, and between two tabs nearer an edge", () => {
    // A tab from 100 to 200.
    expect(dropsInto(150, 100, 100)).toBe(true);
    expect(dropsInto(126, 100, 100)).toBe(true);
    expect(dropsInto(110, 100, 100)).toBe(false);
    expect(dropsInto(190, 100, 100)).toBe(false);
  });
});
