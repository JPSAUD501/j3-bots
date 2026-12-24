// SPDX-License-Identifier: AGPL-3.0-or-later

/** Something the bar remembers of the person on this device: that it is so, or not. */
export interface Kept {
  readonly get: () => boolean;
  readonly set: (is: boolean) => void;
}

const kept = (key: string): Kept => ({
  get: () => {
    try {
      return window.localStorage.getItem(key) !== null;
    } catch {
      // With no storage, it is not so each time.
      return false;
    }
  },
  set: (is) => {
    try {
      if (is) window.localStorage.setItem(key, "1");
      else window.localStorage.removeItem(key);
    } catch {
      // Kept until the page goes.
    }
  },
});

/**
 * Whether they were told that a bot can only see and point on this computer's
 * screen (decision 0192): once is enough, and the bot itself says so when it
 * is asked for more.
 */
export const toldPointsOnly = kept("j3:screen-points-only");

/** Whether something could hear them the last time: the microphone then opens before it is known again (decision 0195). */
export const heardBefore = kept("j3:screen-heard");

/** Whether they want the microphone off while a bot is on the screen, which it is not at first (decision 0195). */
export const microphoneOff = kept("j3:screen-microphone-off");
