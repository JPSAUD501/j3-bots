// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ScreenBar,
  ScreenCursor,
  ScreenMark,
  ScreenPhase,
  ScreenProblem,
  ScreenStroke,
} from "@j3-bots/desktop-bridge/screen";

/** What a run shows: the parts of the bar that are its to say, and the marks over the screen. */
export interface RunView {
  readonly phase: ScreenPhase;
  readonly balloon: ScreenBar["balloon"];
  readonly hears: ScreenBar["hears"];
  readonly account: ScreenBar["account"];
  readonly marks: ReadonlyArray<ScreenMark>;
  /** What the bot drew, apart from its frames: these it keeps for as long as it wants. */
  readonly drawing: ReadonlyArray<ScreenStroke>;
  readonly cursor: ScreenCursor | null;
}

export const openingPhase = (asked: boolean, asks = false): ScreenPhase => ({
  _tag: "opening",
  asks,
  asked,
});

/** Whether asking again may work: the person can put it right, or it may be right the next time. */
const AGAIN: Readonly<Record<ScreenProblem, boolean>> = {
  limit: true,
  "signed-out": true,
  model: true,
  "too-long": true,
  unavailable: true,
  offline: true,
  insecure: false,
  "no-account": true,
  "chosen-account": true,
  capture: true,
  control: true,
  declined: true,
  private: true,
  update: false,
  bot: false,
};

export const problemPhase = (problem: ScreenProblem, again = AGAIN[problem]): ScreenPhase => ({
  _tag: "problem",
  problem,
  again,
});
