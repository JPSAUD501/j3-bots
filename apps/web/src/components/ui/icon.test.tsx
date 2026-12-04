// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronRightIcon, XIcon } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Icon } from "./icon";

// The shift is found by the drawing's Lucide name, so a Lucide that stops naming its drawings
// would leave every icon at its box's centre without a word.
describe("Icon", () => {
  it("moves a glyph that looks off centre by its shift", () => {
    expect(renderToStaticMarkup(<Icon icon={ChevronRightIcon} />)).toContain(
      'viewBox="-0.5 0 24 24"',
    );
  });

  it("draws any other glyph in Lucide's own box", () => {
    expect(renderToStaticMarkup(<Icon icon={XIcon} />)).toContain('viewBox="0 0 24 24"');
  });
});
