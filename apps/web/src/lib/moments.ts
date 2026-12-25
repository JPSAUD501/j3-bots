// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppTarget } from "@j3-bots/contracts";

// What the person waits for, noted as it happens for the code that times it
// (live/reports/telling.ts), which loads once the page is up: until then the
// first of them are kept here. Times are the page's `performance.now()`.

type Moment =
  /** The bots and rooms are drawn. `cold`: none were kept from before. */
  | { readonly _tag: "roster"; readonly at: number; readonly cold: boolean }
  /** The conversation of the roster's row `key` is drawn. `cold`: it had to be read first. */
  | {
      readonly _tag: "conversation";
      readonly key: string;
      readonly at: number;
      readonly cold: boolean;
    }
  | { readonly _tag: "sent"; readonly target: AppTarget };

const kept: Array<Moment> = [];
let listener = (moment: Moment) => {
  if (kept.length < 5) kept.push(moment);
};

export const note = (moment: Moment): void => listener(moment);

/** Notes `moment` with the time of the frame that shows what was just drawn. */
export const noteDrawn = (moment: (at: number) => Moment): void => {
  requestAnimationFrame(() => note(moment(performance.now())));
};

/** Gives `listen` what was noted so far, and every moment from now on. */
export const onMoment = (listen: (moment: Moment) => void): void => {
  for (const moment of kept.splice(0)) listen(moment);
  listener = listen;
};
