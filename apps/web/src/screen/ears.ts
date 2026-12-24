// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type Readable } from "@j3-bots/client-runtime";
import type { Language, ScreenHearing } from "@j3-bots/contracts";
import type { ScreenEarsCue } from "@j3-bots/desktop-bridge/screen";
import type { Level } from "../record/level";
import type { Kept } from "./kept";
import { listen, type Listening, type ListeningEnd, type ListeningOptions } from "./listening";

/**
 * The bar's microphone (decision 0195): off, and why when it went off by
 * itself, or on, from the moment the person has it so. `by` is what hears
 * them, by its name, and null until it does; `takes` is whether what they say
 * is not lost, being kept until then; `worded` counts the times words of
 * theirs came.
 */
export type EarsState =
  | { readonly _tag: "off"; readonly why: Deafness | null }
  | {
      readonly _tag: "on";
      readonly level: Level;
      readonly by: string | null;
      readonly takes: boolean;
      readonly worded: number;
    };

/** Why the microphone is off when the person did not turn it off: `nobody` is there to hear them. */
export type Deafness = Exclude<ListeningEnd, "lost"> | "nobody";

export interface Ears {
  readonly state: Readable<EarsState>;
  /** Turns it on or off, and remembers which for the next time. */
  readonly toggle: () => void;
  /** Forgets why it went off. */
  readonly forget: () => void;
  /**
   * A run is on its way: where something could hear them the last time, the
   * microphone opens now, and what they say is kept until it is known what does.
   */
  readonly expect: (language: Language) => void;
  /** What there is to hear the person: null while nothing can, and it is then off. */
  readonly hearing: (hearing: ScreenHearing | null, language: Language) => void;
  readonly cue: (cue: ScreenEarsCue) => void;
  /** The page is going. */
  readonly close: () => void;
}

/** A microphone lost sooner than this is not opened again by itself. */
const HELD = 2_000;

/** One time the microphone is on. */
interface Turn {
  /** Null until the one before it has let go. */
  listening: Listening | null;
}

const OFF: EarsState = { _tag: "off", why: null };
const SILENT: Level = { open: () => ({ read: () => 0, close: () => {} }) };

/**
 * The person's one choice, on or off, kept from a bot on the screen to the
 * next: unless it is off, the microphone opens as soon as something can hear.
 */
export const makeEars = ({
  off,
  before: heardBefore,
  ...options
}: Pick<ListeningOptions, "open" | "call" | "say"> & {
  readonly off: Kept;
  /** Whether something could hear them the last time. */
  readonly before: Kept;
}): Ears => {
  const state = new Cell<EarsState>(OFF);
  let hearing: ScreenHearing | null = null;
  let language: Language = "en";
  let current: Turn | null = null;
  /** A run is on its way, and it is not known yet what hears them in it. */
  let expects = false;
  /** It closed because nobody was there: only the person opens it again, or the next run. */
  let left = false;
  let worded = 0;
  /** The last one that ended, and when nothing hears it any more. */
  let last: Listening | null = null;
  let before = Promise.resolve();

  const end = (dropped: boolean) => {
    // Its last words may still be waited for.
    if (dropped) void last?.stop(true);
    if (current === null) return;
    const { listening } = current;
    current = null;
    if (listening !== null) {
      last = listening;
      before = listening.stop(dropped);
    }
    state.set(OFF);
  };

  const start = () => {
    if (current !== null) return;
    const turn: Turn = { listening: null };
    current = turn;
    state.set({ _tag: "on", level: SILENT, by: null, takes: false, worded });
    void before.then(() => {
      if (current !== turn || (hearing === null && !expects)) return;
      const began = performance.now();
      const listening = listen({
        ...options,
        hearing,
        language,
        heard: (now) => {
          if (current === turn) state.set({ _tag: "on", level: listening.level, ...now, worded });
        },
        worded: () => {
          worded += 1;
          const now = state.get();
          if (current === turn && now._tag === "on") state.set({ ...now, worded });
        },
        ended: (why) => {
          if (current !== turn) return;
          end(false);
          if (why === "lost") {
            // Another may have taken its place.
            if (performance.now() - began > HELD) start();
            else state.set({ _tag: "off", why: "no-microphone" });
            return;
          }
          // Only the person can allow it, and each time would end the same.
          if (why === "denied") off.set(true);
          if (why === "silence") left = true;
          state.set({ _tag: "off", why });
        },
      });
      turn.listening = listening;
    });
  };
  const heard = () => hearing !== null && (hearing.live !== null || hearing.phrases !== null);

  return {
    state,
    toggle: () => {
      if (current !== null) {
        off.set(true);
        end(false);
        return;
      }
      off.set(false);
      left = false;
      if (heard() || expects) start();
      else state.set({ _tag: "off", why: "nobody" });
    },
    forget: () => {
      if (current === null) state.set(OFF);
    },
    expect: (spoken) => {
      if (hearing !== null) {
        hearing = null;
        left = false;
        end(true);
      }
      language = spoken;
      expects = true;
      if (current !== null) return;
      state.set(OFF);
      if (!off.get() && !left && heardBefore.get()) start();
    },
    hearing: (next, spoken) => {
      const known = hearing !== null;
      const could = heard();
      const was = state.get();
      const failed = expects && was._tag === "off" && was.why !== null;
      hearing = next;
      language = spoken;
      expects = false;
      if (next !== null) heardBefore.set(heard());
      if (next !== null && !heard() && !known) end(true);
      if (next === null) {
        left = false;
        end(true);
        return;
      }
      // One that is off may still have what was said before anything heard it.
      last?.hearing(next);
      current?.listening?.hearing(next);
      // One that already failed on the way would only fail again.
      if (failed || (heard() === could && known)) return;
      // It has changed what a microphone that is off has to say, or can do.
      if (current === null) state.set(heard() || off.get() ? OFF : { _tag: "off", why: "nobody" });
      if (heard() && !off.get() && !left) start();
    },
    cue: (cue) => {
      if (cue._tag === "hush") {
        left = true;
        end(true);
      } else if (cue._tag === "unsaid") {
        void last?.stop(true);
        current?.listening?.forget();
      } else {
        last?.cue(cue);
        current?.listening?.cue(cue);
      }
    },
    close: () => {
      hearing = null;
      end(true);
    },
  };
};
