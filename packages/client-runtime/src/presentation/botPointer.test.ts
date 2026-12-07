// SPDX-License-Identifier: AGPL-3.0-or-later
import { pointer } from "@j3-bots/design-tokens";
import { describe, expect, it } from "vite-plus/test";
import { pointerAside } from "./botPointer.ts";

describe("a bot pointer while the person holds the tab", () => {
  it("moves aside toward the page's middle", () => {
    expect(pointerAside({ x: 0.2, y: 0.2 })).toEqual(pointer.aside);
    expect(pointerAside({ x: 0.9, y: 0.9 })).toEqual({ x: -pointer.aside.x, y: -pointer.aside.y });
  });
});
