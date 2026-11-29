// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { type Channels, over, readableOn } from "./controlsColor";

const ink: Channels = [17, 17, 17, 255];
const paper: Channels = [255, 255, 255, 255];
const stage: Channels = [12, 14, 20, 255];
const stageText: Channels = [240, 240, 245, 255];
const scrim: Channels = [0, 0, 0, 77];

describe("the window controls' symbols", () => {
  it("take the text of what lies on top where it reads, as a row's on the page", () => {
    expect(readableOn([ink, ink], paper)).toBe(0);
  });

  it("take the surface's own text where what lies on top inherits the page's, as a scrim over the dark first-run stage", () => {
    // The scrim sets no color, so it carries the light theme's dark text.
    expect(readableOn([ink, stageText], over(scrim, stage))).toBe(1);
  });

  it("keep the text on top over a backdrop that has none of its own, as the image viewer's", () => {
    // The viewer's white text lies over a black backdrop, which inherits the page's dark text.
    expect(readableOn([paper, ink], [0, 0, 0, 255])).toBe(0);
  });

  it("take the one that reads best where none reads well, and skip a color that could not be read", () => {
    const grey: Channels = [128, 128, 128, 255];
    expect(readableOn([null, [118, 118, 118, 255], [150, 150, 150, 255]], grey)).toBe(2);
  });
});
