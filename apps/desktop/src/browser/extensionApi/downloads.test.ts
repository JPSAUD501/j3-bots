// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { type ChromeDownload, downloadPathOf, searchDownloads } from "./downloads.ts";

const item = (
  id: number,
  filename: string,
  startTime: string,
  more: Partial<ChromeDownload> = {},
): ChromeDownload => {
  const name = filename.split("/").at(-1) ?? "";
  return {
    id,
    url: `https://harbor.example/files/${name}`,
    finalUrl: `https://cdn.harbor.example/${name}`,
    referrer: "",
    filename,
    incognito: false,
    danger: "safe",
    mime: "application/pdf",
    startTime,
    state: "complete",
    paused: false,
    canResume: false,
    bytesReceived: 100,
    totalBytes: 100,
    fileSize: 100,
    exists: true,
    ...more,
  };
};

const TIDES = item(1, "/home/rosa/Downloads/tides.pdf", "2026-12-01T10:00:00.000Z");
const FERRY = item(2, "/home/rosa/Downloads/ferry.pdf", "2026-12-02T10:00:00.000Z", {
  totalBytes: 900,
});
const MAP = item(3, "/home/rosa/Downloads/harbor map.png", "2026-12-03T10:00:00.000Z", {
  mime: "image/png",
  state: "in_progress",
  totalBytes: 50,
});
const ALL = [TIDES, FERRY, MAP];
const ids = (found: ReadonlyArray<ChromeDownload>) => found.map((each) => each.id);

describe("downloads search", () => {
  it("finds the latest begun first, every word in a name or an address, none with a -word", () => {
    assert.deepStrictEqual(ids(searchDownloads(ALL, {})), [3, 2, 1]);
    assert.deepStrictEqual(ids(searchDownloads(ALL, { query: ["harbor", "PNG"] })), [3]);
    assert.deepStrictEqual(ids(searchDownloads(ALL, { query: ["cdn", "-ferry"] })), [3, 1]);
  });

  it("keeps to the fields and the bounds given, ordered and limited as asked", () => {
    assert.deepStrictEqual(ids(searchDownloads(ALL, { state: "complete" })), [2, 1]);
    assert.deepStrictEqual(
      ids(searchDownloads(ALL, { startedAfter: "2026-12-01T12:00:00Z" })),
      [3, 2],
    );
    assert.deepStrictEqual(
      ids(searchDownloads(ALL, { orderBy: ["-totalBytes"], limit: 2 })),
      [2, 1],
    );
    assert.deepStrictEqual(
      ids(searchDownloads(ALL, { orderBy: ["mime", "startTime"] })),
      [1, 2, 3],
    );
  });

  it("refuses a field it cannot order by, and a time it cannot read, as Chrome does", () => {
    assert.throws(() => searchDownloads(ALL, { orderBy: ["referrer"] }), "Invalid orderBy field");
    assert.throws(
      () => searchDownloads(ALL, { startedAfter: "yesterday" }),
      "Invalid query filter",
    );
  });
});

describe("a download's file name", () => {
  it("goes under the downloads folder, in its folders", () => {
    assert.deepStrictEqual(downloadPathOf("harbor/tides.pdf").split(/[/\\]/), [
      "harbor",
      "tides.pdf",
    ]);
  });

  it("is refused where it would reach out of the downloads folder", () => {
    for (const name of ["/etc/passwd", "../tides.pdf", "harbor/../../x", "C:\\x", "", "a//b"])
      assert.throws(() => downloadPathOf(name), "Invalid filename");
  });
});
