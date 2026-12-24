// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  MAX_SCREEN_REQUEST_LENGTH,
  SCREEN_JUDGES,
  ScreenHeardId,
  type ScreenClientFrame,
  type ScreenMeaning,
  type ScreenMoment,
  type ScreenNames,
} from "@j3-bots/contracts";

// What the person's words mean for what is on the screen as they say them is
// for the bot's own model to judge, on the server and beside the bot (decision
// 0195). Here is what it was asked, and what it said of it. Nothing in the app
// knows what any word means.

/** How long a judgement is waited for, in ms: past the server's own limit, none comes. */
const GIVEN_UP = 3_500;

/** What the person said, and what was on the screen. */
export interface Heard {
  /** The same for the same words at the same moment. */
  readonly key: string;
  /** Where in all they said the words begin and end. */
  readonly from: number;
  readonly to: number;
  readonly said: string;
  readonly moment: ScreenMoment;
  /** What could be pressed, and what of it their last words name. */
  readonly names: ScreenNames;
  readonly pointed: string | null;
}

/** What that means; `names` one thing by its name when it is a press. */
interface Verdict extends Heard {
  readonly id: ScreenHeardId;
  readonly meaning: ScreenMeaning["_tag"];
  readonly name: string | null;
}

export interface Judging {
  /** What to send to have `heard` judged; null when it was, or as many are still being judged as can be. */
  readonly ask: (
    heard: Heard,
    now: number,
  ) => Extract<ScreenClientFrame, { readonly type: "heard" }> | null;
  /** Takes a judgement; null for one that was not asked for. */
  readonly judged: (id: ScreenHeardId, meaning: ScreenMeaning) => Verdict | null;
  /** That of the last words judged. */
  readonly newest: () => Verdict | null;
  /** The last that was sent. */
  readonly last: () => number;
  /** Whether that one, or one before it, is still being judged. */
  readonly waits: (id: number, now: number) => boolean;
}

/**
 * Whether the bot may act on the answer at once: it is about what waits for
 * them, or they just named another thing. Of all other words only one is
 * judged at a time, so that these never wait for talk to be.
 */
const decides = ({ moment, from, pointed }: Heard, before: Heard | null): boolean =>
  moment._tag === "question" ||
  moment._tag === "step" ||
  (pointed !== null && (before?.from !== from || before.pointed !== pointed));

const cut = (words: string) => words.slice(-MAX_SCREEN_REQUEST_LENGTH);

/** `moment` with no more words than a frame takes. */
const cutMoment = (moment: ScreenMoment): ScreenMoment => {
  switch (moment._tag) {
    case "question":
    case "step":
      return { ...moment, before: cut(moment.before) };
    case "busy":
      return { ...moment, asked: cut(moment.asked) };
    case "free":
      return moment;
  }
};

export const makeJudging = (): Judging => {
  let last = 0;
  let lastAsked: Heard | null = null;
  /** The names as the server has them. */
  let names: ReadonlyArray<string> = [];
  let newest: Verdict | null = null;
  const pending = new Map<
    ScreenHeardId,
    { readonly heard: Heard; readonly since: number; readonly decides: boolean }
  >();

  const giveUp = (now: number) => {
    for (const [id, { since }] of pending) if (now - since > GIVEN_UP) pending.delete(id);
  };

  return {
    ask: (heard, now) => {
      giveUp(now);
      if (heard.key === lastAsked?.key || pending.size >= SCREEN_JUDGES) return null;
      const isDeciding = decides(heard, lastAsked);
      if (!isDeciding && [...pending.values()].some((one) => !one.decides)) return null;
      last += 1;
      lastAsked = heard;
      const id = ScreenHeardId.make(last);
      pending.set(id, { heard, since: now, decides: isDeciding });
      const its = heard.names.map(({ name }) => name);
      // Only a press needs them.
      const isTold =
        heard.moment._tag !== "free" ||
        (its.length === names.length && its.every((name, nth) => name === names[nth]));
      if (!isTold) names = its;
      return {
        type: "heard",
        id,
        said: cut(heard.said),
        moment: cutMoment(heard.moment),
        names: isTold ? null : its,
      };
    },
    judged: (id, meaning) => {
      const asked = pending.get(id);
      if (asked === undefined) return null;
      pending.delete(id);
      const { heard } = asked;
      const name = meaning._tag === "press" ? (heard.names[meaning.nth]?.name ?? null) : null;
      const verdict: Verdict = { ...heard, id, meaning: meaning._tag, name };
      if (newest === null || id > newest.id) newest = verdict;
      return verdict;
    },
    newest: () => newest,
    last: () => last,
    waits: (id, now) => {
      giveUp(now);
      return [...pending.keys()].some((one) => one <= id);
    },
  };
};
