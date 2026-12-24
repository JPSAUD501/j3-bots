// SPDX-License-Identifier: AGPL-3.0-or-later
/** A bot on the person's screen, as the gallery shows it: its bar in every phase and its marks. Development only. */
import type { Bot } from "@j3-bots/contracts";
import type {
  ScreenBar,
  ScreenBot,
  ScreenCursor,
  ScreenMark,
  ScreenPhase,
  ScreenProblem,
} from "@j3-bots/desktop-bridge/screen";

export const screenBotOf = ({ id, profile: { name, avatar } }: Bot): ScreenBot => ({
  id,
  name,
  avatar,
});

/** A bar at rest, with what `changes` says of it instead. */
export const sampleBar = (
  bot: Bot,
  phase: ScreenPhase,
  changes: Partial<ScreenBar> = {},
): ScreenBar => ({
  bot: screenBotOf(bot),
  phase,
  stand: { hangs: true, at: { x: 0, y: 0 }, systemDrags: false },
  beside: null,
  balloon: null,
  hears: { live: "ChatGPT", phrases: "OpenAI" },
  acts: true,
  account: "ChatGPT",
  escapeStops: true,
  source: null,
  ...changes,
});

/** Every problem the bar tells, with whether asking again may work, as the app has it (`view.ts`). */
export const screenProblems: Readonly<Record<ScreenProblem, boolean>> = {
  unavailable: true,
  offline: true,
  capture: true,
  control: true,
  declined: true,
  limit: true,
  "signed-out": true,
  "no-account": true,
  "chosen-account": true,
  model: true,
  "too-long": true,
  private: true,
  insecure: false,
  update: false,
  bot: false,
};

/** What Scout shows on the sample page, whose places are the ones `SamplePage` draws. */
export const sampleMarks: ReadonlyArray<ScreenMark> = [
  {
    id: 1,
    part: { from: { x: 40, y: 164 }, to: { x: 296, y: 200 } },
    text: "The total here still has last month’s shipping in it.",
  },
  {
    id: 2,
    part: { from: { x: 658, y: 78 }, to: { x: 738, y: 98 } },
    text: "Your 12 invoices",
  },
];

/** Its own pointer, which has just clicked there. */
export const sampleCursor: ScreenCursor = {
  move: 1,
  from: { x: 640, y: 372 },
  to: { x: 640, y: 372 },
  label: "Send",
  drags: false,
  clicked: { nth: 1, at: { x: 640, y: 372 } },
  away: false,
};
