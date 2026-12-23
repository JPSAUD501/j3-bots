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

/** How many pictures one conversation names. */
const PICTURES = 6;

/** How many more names there are before the app is told of them. */
const AT_ONCE = 8;

/**
 * Names what is on the screen, for the app to know one as the person says it
 * (decision 0195): it asks the bot at that very moment, sure enough of words
 * that still come. The names are only ever a reason to ask sooner.
 */
export const makeNames = Effect.fn("ScreenNames.make")(function* (
  send: (frame: ScreenServerFrame) => Effect.Effect<void>,
) {
  const ask = yield* makeAside({ instructions: SCREEN_NAMES_INSTRUCTIONS, turns: PICTURES });
  const running = yield* FiberHandle.make<void, never>();
  /** The last picture whose names were asked for. */
  let named: ScreenPicture | null = null;

  const read = Effect.fn("ScreenNames.read")(
    function* (account: ScreenAccount, picture: ScreenPicture) {
      const names = new Set<string>();
      const cutter = lineCutter();
      let told = 0;
      const take = (line: string) => {
        const name = line.replace(/^\s*[-*\u2022]\s+/, "").trim();
        if (name !== "" && name.length <= MAX_LABEL_LENGTH && names.size < MAX_SCREEN_NAMES) {
          names.add(name);
        }
      };
      const tell = (least: number) =>
        Effect.suspend(() => {
          if (names.size - told < least) return Effect.void;
          told = names.size;
          return send({ type: "names", names: [...names] satisfies ScreenNames });
        });
      yield* ask(account, { text: SCREEN_NAMES_ASK, picture: picture.jpeg, speech: null }).pipe(
        Stream.runForEach((piece) => {
          for (const line of cutter.take(piece)) take(line);
          return tell(AT_ONCE);
        }),
      );
      take(cutter.end());
      yield* tell(1);
    },
    Effect.catchTag("ScreenModelFailed", ({ reason, detail }) =>
      Effect.logWarning("What is on a screen was not named").pipe(
        Effect.annotateLogs({ reason, detail }),
      ),
    ),
  );

  return {
    /** Has the app told the names on `picture`, in place of any still being read. */
    of: (account: ScreenAccount, picture: ScreenPicture): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (named === picture) return Effect.void;
        named = picture;
        return Effect.asVoid(FiberHandle.run(running, read(account, picture)));
      }),
  };
});
