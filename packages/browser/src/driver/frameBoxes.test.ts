// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { frameRefs, placeFrames, withoutBoxes, withoutFrameBoxes } from "./frameBoxes.ts";

const tree = [
  '- textbox "Display name" [ref=e3] [box=10,20,200,21]',
  "- iframe [ref=e5] [box=40,120,300,150]:",
  '  - button "Send: now" [ref=f1e2] [box=8,8,50,21]',
  "  - iframe [active] [ref=f1e4] [box=8,40,200,80]:",
  '    - link "Help" [ref=f2e1] [cursor=pointer] [box=2,3,30,17]',
  "  - text: Open [box=1,2,3,4]",
  '- button "Save" [ref=e9] [box=10,300,60,21]',
].join("\n");

describe("placeFrames", () => {
  it("moves what frames hold into the viewport, frames within frames too, but not the page's text", () => {
    const placed = placeFrames(
      tree,
      new Map([
        ["e5", { x: 52, y: 138 }],
        ["f1e4", { x: 9.5, y: 41 }],
      ]),
    );
    expect(placed.split("\n")).toEqual([
      '- textbox "Display name" [ref=e3] [box=10,20,200,21]',
      "- iframe [ref=e5] [box=40,120,300,150]:",
      '  - button "Send: now" [ref=f1e2] [box=60,146,50,21]',
      "  - iframe [active] [ref=f1e4] [box=60,178,200,80]:",
      '    - link "Help" [ref=f2e1] [cursor=pointer] [box=64,182,30,17]',
      "  - text: Open [box=1,2,3,4]",
      '- button "Save" [ref=e9] [box=10,300,60,21]',
    ]);
  });

  it("drops the boxes in a frame whose content it cannot place, and in the frames within it", () => {
    const placed = placeFrames(tree, new Map([["f1e4", { x: 9, y: 41 }]]));
    expect(placed.split("\n")).toEqual([
      '- textbox "Display name" [ref=e3] [box=10,20,200,21]',
      "- iframe [ref=e5] [box=40,120,300,150]:",
      '  - button "Send: now" [ref=f1e2]',
      "  - iframe [active] [ref=f1e4]:",
      '    - link "Help" [ref=f2e1] [cursor=pointer]',
      "  - text: Open [box=1,2,3,4]",
      '- button "Save" [ref=e9] [box=10,300,60,21]',
    ]);
    expect(withoutFrameBoxes(tree)).toBe(placed);
  });

  it("lists the frames by their refs", () => {
    expect(frameRefs(tree)).toEqual(["e5", "f1e4"]);
  });
});

describe("withoutBoxes", () => {
  it("takes every box out and leaves the rest of each line, the page's text included", () => {
    expect(withoutBoxes(tree).split("\n")).toEqual([
      '- textbox "Display name" [ref=e3]',
      "- iframe [ref=e5]:",
      '  - button "Send: now" [ref=f1e2]',
      "  - iframe [active] [ref=f1e4]:",
      '    - link "Help" [ref=f2e1] [cursor=pointer]',
      "  - text: Open [box=1,2,3,4]",
      '- button "Save" [ref=e9]',
    ]);
  });
});
