// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { FolderEntry } from "@j3-bots/contracts";
import { HOLD_STILL_MS, isPassedOver, look, wanted, type Watched } from "./folderArrivals.ts";

const file = (name: string, size: number, identity: string, modifiedMs = 1): FolderEntry => ({
  name,
  size,
  modifiedMs,
  identity,
});

const names = (entries: ReadonlyArray<FolderEntry>) => entries.map((entry) => entry.name);

/** Looks again and again at `entries`, `HOLD_STILL_MS` apart, from `watched`, until nothing settles. */
const settle = (watched: Watched, entries: ReadonlyArray<FolderEntry>, at: number) => {
  const first = look(watched, entries, [], at);
  return { first, settled: look(first, entries, [], at + HOLD_STILL_MS) };
};

describe("what arrives in a folder", () => {
  it("passes over what is no finished file of the person's", () => {
    for (const name of [
      "report.pdf.crdownload",
      "movie.mkv.part",
      "song.mp3.!qB",
      "~$report.docx",
      ".DS_Store",
      "Thumbs.db",
      "desktop.ini",
    ]) {
      assert.isTrue(isPassedOver(name), name);
    }
    assert.isFalse(isPassedOver("report.pdf"));
  });

  it("matches a name with a pattern whatever its case", () => {
    assert.isTrue(wanted("Fatura-Março.PDF", ["*.pdf"]));
    assert.isTrue(wanted("fatura 03.pdf", ["fatura*"]));
    assert.isFalse(wanted("photo.jpg", ["*.pdf", "fatura*"]));
    assert.isTrue(wanted("photo.jpg", []));
  });

  it("starts from what the folder holds: nothing there arrives", () => {
    const first = look({ known: null, settling: [] }, [file("old.pdf", 10, "1")], [], 0);
    assert.deepStrictEqual(first.arrived, []);
    assert.deepStrictEqual(names(first.known), ["old.pdf"]);
  });

  it("takes a file that arrives once it holds still, and only once", () => {
    const start: Watched = { known: [], settling: [] };
    const growing = look(start, [file("scan.pdf", 10, "1")], [], 0);
    assert.deepStrictEqual(growing.arrived, []);
    const grown = look(growing, [file("scan.pdf", 20, "1", 2)], [], HOLD_STILL_MS);
    assert.deepStrictEqual(grown.arrived, [], "it grew: not complete yet");
    const still = look(grown, [file("scan.pdf", 20, "1", 2)], [], 2 * HOLD_STILL_MS);
    assert.deepStrictEqual(names(still.arrived), ["scan.pdf"]);
    const again = look(still, [file("scan.pdf", 20, "1", 2)], [], 3 * HOLD_STILL_MS);
    assert.deepStrictEqual(again.arrived, []);
  });

  it("takes a download as it finishes, and a finished file renamed as no arrival", () => {
    const downloading: Watched = { known: [file("report.pdf.crdownload", 50, "7")], settling: [] };
    const finished = settle(downloading, [file("report.pdf", 50, "7")], 0);
    assert.deepStrictEqual(names(finished.settled.arrived), ["report.pdf"]);

    const kept: Watched = { known: [file("report.pdf", 50, "7")], settling: [] };
    const renamed = settle(kept, [file("Relatório.pdf", 50, "7")], 0);
    assert.deepStrictEqual(renamed.first.arrived, []);
    assert.deepStrictEqual(renamed.settled.arrived, []);
  });

  it("takes only the files the routine's patterns want", () => {
    const start: Watched = { known: [], settling: [] };
    const entries = [file("fatura.pdf", 5, "1"), file("photo.jpg", 5, "2")];
    const first = look(start, entries, ["*.pdf"], 0);
    const then = look(first, entries, ["*.pdf"], HOLD_STILL_MS);
    assert.deepStrictEqual(names(then.arrived), ["fatura.pdf"]);
  });
});
