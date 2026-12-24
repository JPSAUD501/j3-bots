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
  ScreenStroke,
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

const spots = (...places: ReadonlyArray<readonly [x: number, y: number]>) =>
  places.map(([x, y]) => ({ x, y }));
const plain = { color: null, weight: "normal" } as const;
const line = { _tag: "path", smooth: false, arrow: false, filled: false } as const;
const curve = { ...line, smooth: true };

/** What Scout drew there: a ring and a way from it, and a small house. */
const strokes: ReadonlyArray<Omit<ScreenStroke, "id">> = [
  {
    shape: {
      _tag: "oval",
      area: { from: { x: 214, y: 162 }, to: { x: 306, y: 204 } },
      filled: false,
    },
    pen: plain,
  },
  {
    shape: { ...curve, arrow: true, points: spots([312, 186], [380, 196], [432, 150], [470, 96]) },
    pen: plain,
  },
  {
    shape: { _tag: "text", at: { x: 474, y: 72 }, text: "Pay this one" },
    pen: { color: "#1971c2", weight: "normal" },
  },
  {
    shape: {
      _tag: "rect",
      area: { from: { x: 420, y: 276 }, to: { x: 540, y: 366 } },
      filled: true,
    },
    pen: { color: "#ffd43b", weight: "normal" },
  },
  {
    shape: { ...line, filled: true, points: spots([404, 280], [480, 214], [556, 280], [404, 280]) },
    pen: { color: "#e03131", weight: "normal" },
  },
  {
    shape: {
      _tag: "rect",
      area: { from: { x: 464, y: 316 }, to: { x: 496, y: 366 } },
      filled: true,
    },
    pen: { color: "#8f5a34", weight: "thin" },
  },
  {
    shape: { ...curve, points: spots([40, 372], [110, 340], [180, 376], [250, 344], [330, 374]) },
    pen: { color: "#2f9e44", weight: "thick" },
  },
];
export const sampleDrawing: ReadonlyArray<ScreenStroke> = strokes.map((stroke, nth) => ({
  id: nth + 1,
  ...stroke,
}));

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
