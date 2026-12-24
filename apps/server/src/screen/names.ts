// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  MAX_LABEL_LENGTH,
  MAX_SCREEN_NAMES,
  type ScreenNames,
  type ScreenPicture,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import { SCREEN_NAMES_ASK, SCREEN_NAMES_INSTRUCTIONS } from "@j3-bots/prompts";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Stream from "effect/Stream";
import type { ScreenAccount } from "./accounts.ts";
import { makeAside } from "./aside.ts";
import { lineCutter } from "./commands.ts";

/** A line of it: where, when it may be pressed, and the name. */
const LINE = /^\s*(?:[-*\u2022]\s+)?(?:(\d{1,5})\s*,\s*(\d{1,5})\s+)?(.*?)\s*$/;

/** How many pictures one conversation names. */
const PICTURES = 6;

/** How many more names there are before the app is told of them. */
const AT_ONCE = 8;

/**
 * Names what is on the screen, and where, for the app to know one as the
 * person says it (decision 0195): it asks the bot at that very moment, sure
 * enough of words that still come, or presses it when that is all they asked.
 */
export const makeNames = Effect.fn("ScreenNames.make")(function* (
  send: (frame: ScreenServerFrame) => Effect.Effect<void>,
) {
  const aside = yield* makeAside({ instructions: SCREEN_NAMES_INSTRUCTIONS, turns: PICTURES });
  const running = yield* FiberHandle.make<void, never>();
  /** The last picture whose names were asked for. */
  let named: ScreenPicture | null = null;

  const read = Effect.fn("ScreenNames.read")(
    function* (account: ScreenAccount, picture: ScreenPicture, nth: number) {
      const names: Array<ScreenNames[number]> = [];
      const cutter = lineCutter();
      let told = 0;
      const take = (line: string) => {
        const [, x, y, name = ""] = LINE.exec(line) ?? [];
        if (name === "" || name.length > MAX_LABEL_LENGTH || names.length >= MAX_SCREEN_NAMES) {
          return;
        }
        const at = x === undefined || y === undefined ? null : { x: Number(x), y: Number(y) };
        const isOn = at !== null && at.x < picture.width && at.y < picture.height;
        names.push({ name, at: isOn ? at : null });
      };
      const tell = (whole: boolean) => {
        told = names.length;
        return send({ type: "names", picture: nth, names: [...names], whole });
      };
      const shows = { text: SCREEN_NAMES_ASK, picture: picture.jpeg, speech: null };
      yield* aside
        .turn(account, () => shows)
        .pipe(
          Stream.runForEach((piece) => {
            for (const line of cutter.take(piece)) take(line);
            return names.length - told < AT_ONCE ? Effect.void : tell(false);
          }),
        );
      take(cutter.end());
      if (names.length > 0) yield* tell(true);
      // The next is opened as soon as this one served, and not with its first picture.
      yield* aside.ready(account);
    },
    Effect.catchTag("ScreenModelFailed", ({ reason, detail }) =>
      Effect.logWarning("What is on a screen was not named").pipe(
        Effect.annotateLogs({ reason, detail }),
      ),
    ),
  );

  return {
    /** Has the app told the names on `picture`, its `nth`, in place of any still being read. */
    of: (account: ScreenAccount, picture: ScreenPicture, nth: number): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (named === picture) return Effect.void;
        named = picture;
        return Effect.asVoid(FiberHandle.run(running, read(account, picture, nth)));
      }),
  };
});
