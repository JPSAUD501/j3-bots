// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { pageCountOf, pageSelectionOf, pagesIn } from "./print.ts";

describe("the pages the print preview picks", () => {
  it("reads ranges as Chrome does: pages, runs and a run to the end, each page once and in order", () => {
    const picked = pageSelectionOf({ _tag: "custom", ranges: " 11-13, 1-5,8, 4-6, 12-" }, 20);
    assert.deepStrictEqual(picked, {
      _tag: "some",
      runs: [
        { from: 1, to: 6 },
        { from: 8, to: 8 },
        { from: 11, to: 20 },
      ],
    });
    assert.strictEqual(pagesIn(picked, 20), 17);
  });

  it("refuses a range that is no page of the document", () => {
    for (const ranges of ["0", "3-1", "4-21", "1-5 8", "a", "", " , ", "-3"]) {
      assert.deepStrictEqual(pageSelectionOf({ _tag: "custom", ranges }, 20), {
        _tag: "badRange",
      });
    }
  });

  it("takes every page typed as ranges as all of it", () => {
    assert.deepStrictEqual(pageSelectionOf({ _tag: "custom", ranges: "1-2, 3" }, 3), {
      _tag: "all",
    });
  });

  it("picks the odd and the even pages, and none of a page alone that is even", () => {
    assert.deepStrictEqual(pageSelectionOf({ _tag: "even" }, 5), {
      _tag: "some",
      runs: [
        { from: 2, to: 2 },
        { from: 4, to: 4 },
      ],
    });
    assert.strictEqual(pagesIn(pageSelectionOf({ _tag: "odd" }, 5), 5), 3);
    assert.deepStrictEqual(pageSelectionOf({ _tag: "even" }, 1), { _tag: "noPages" });
  });
});

/**
 * A PDF laid out as Chromium writes one: objects at the offsets its
 * cross-reference table lists, the catalog and the page tree after the
 * document's information.
 */
const pdfOf = (objects: ReadonlyArray<string>, root: number): Uint8Array => {
  let body = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<</Size ${objects.length + 1}\n/Root ${root} 0 R\n/Info 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, "latin1");
};

describe("how many pages a PDF Chromium made holds", () => {
  it("is the page tree's count, which the catalog names", () => {
    const pdf = pdfOf(
      [
        "<</Title (Plain)>>",
        "<</Type /Page /Parent 4 0 R>>",
        "<</Type /Page /Parent 4 0 R>>",
        "<</Type /Pages\n/Count 2\n/Kids [2 0 R 3 0 R]>>",
        "<</Type /Catalog\n/Pages 4 0 R>>",
      ],
      5,
    );
    assert.strictEqual(pageCountOf(pdf), 2);
  });

  it("is not what the page's title or language says", () => {
    // A page's title comes first in the file, and its language in the catalog itself.
    const pdf = pdfOf(
      [
        "<</Title (<</Type /Pages /Count 99 \\(/Pages 1 0 R\\)>>) /Subject <2F436F756E742039>>>",
        "<</Type /Page /Parent 3 0 R>>",
        "<</Type /Pages\n/Count 1\n/Kids [2 0 R]>>",
        "<</Type /Catalog\n/Lang (x /Pages 1 0 R)\n/Pages 3 0 R>>",
      ],
      4,
    );
    assert.strictEqual(pageCountOf(pdf), 1);
  });

  it("is unknown in a file it cannot read so", () => {
    assert.isNull(pageCountOf(Buffer.from("%PDF-1.4\n<</Type /Pages /Count 3>>\n%%EOF")));
  });
});
