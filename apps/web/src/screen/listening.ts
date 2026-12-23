// SPDX-License-Identifier: AGPL-3.0-or-later
import { levelOf } from "@j3-bots/client-runtime/presentation";
import {
  type Language,
  SCREEN_SPEECH_RATE,
  type ScreenHearing,
  ScreenListenId,
  type ScreenRequestFailure,
} from "@j3-bots/contracts";
import type { ScreenBarSaid, ScreenEarsCue } from "@j3-bots/desktop-bridge/screen";
import type { MicrophoneFailure } from "../components/microphoneFailure";
import type { OpenTrack } from "../live/microphone";
import type { Level } from "../record/level";
import type { Call, OfferCall } from "./realtime";
import { makePhrases, makeVoiceFinder, type Phrases } from "./utterance";
import { wavOf } from "./wav";

/**
 * How long a call has to begin, from the offer: more than the server gives an
 * account to take it, so that it knows which one did not.
 */
const BEGINS_WITHIN = 15_000;
/** How long after a call dropped something else hears: what the app still says of that call has come by then. */
const HEARS_AGAIN_AFTER = 500;
/** A call that lasted this long was a good one: the next one that drops is called again too. */
const GOOD_CALL = 60_000;
/** How long the microphone stays open with no word said. */
const NO_WORDS_FOR = 5 * 60_000;
/** The words of a voice heard this shortly before it goes off are still to come, and how long they take. */
const LAST_WORDS = 1_500;
/** A piece of sound comes every tenth of a second: one older than this says nothing of now. */
const LEVEL_KEPT = 250;

/** Why it no longer listens: `lost` is the microphone unplugged, or changed for another. */
export type ListeningEnd = MicrophoneFailure | ScreenRequestFailure | "silence" | "lost";

export interface Listening {
  /** How loud it is now, once something hears it. */
  readonly level: Level;
  /** What there is to hear the person has changed: what is called or recorded from now on goes there. */
  readonly hearing: (hearing: ScreenHearing) => void;
  /** What the app says of the call, or of a recording. */
  readonly cue: (cue: Exclude<ScreenEarsCue, { readonly _tag: "hush" }>) => void;
  /**
   * Lets the microphone go at once, and resolves when nothing hears it any
   * more. The last words said still count, unless they are `dropped`, which
   * may be said later too.
   */
  readonly stop: (dropped?: boolean) => Promise<void>;
}

export interface ListeningOptions {
  readonly hearing: ScreenHearing;
  readonly language: Language;
  readonly open: OpenTrack;
  readonly call: OfferCall;
  readonly say: (said: ScreenBarSaid) => void;
  /** What hears the person now, by its name; null while nothing does yet. */
  readonly heardBy: (name: string | null) => void;
  /** They said something in words. */
  readonly worded: () => void;
  /** It ended by itself, or never began. */
  readonly ended: (why: ListeningEnd) => void;
}

/** How many times something was had to hear the person, as `ScreenListenId` counts them. */
let listens = 0;

const after = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Opens the microphone and has what the person says heard while it is open
 * (decision 0195): over a call to the live voice, made again once if it
 * drops, and otherwise a phrase at a time, each sent as a recording.
 */
export const listen = ({
  hearing: first,
  language,
  open,
  call: offerCall,
  say,
  heardBy,
  worded,
  ended,
}: ListeningOptions): Listening => {
  const isVoice = makeVoiceFinder();
  let hearing = first;
  let microphone: { readonly stop: () => void } | null = null;
  let stopping: Promise<void> | null = null;
  const letGo = Promise.withResolvers<void>();
  /** Its words count, and those still to come once the microphone is off. */
  let hears = false;
  /** Something hears it right now. */
  let reached = false;
  let call: Call | null = null;
  let phrases: Phrases | null = null;
  let calledAgain = false;
  /** What the app was told to have the person heard with, until it is told that has ended. */
  let at: ScreenListenId | null = null;
  let loud = { level: 0, at: Number.NEGATIVE_INFINITY };
  let voiceAt = Number.NEGATIVE_INFINITY;
  let wasVoice = false;
  let silence: number | undefined;

  const words = () => {
    window.clearTimeout(silence);
    silence = window.setTimeout(() => finish("silence"), NO_WORDS_FOR);
  };
  const said = () => {
    if (stopping !== null) return;
    words();
    worded();
  };
  const isHeardBy = (name: string | null) => {
    reached = name !== null;
    heardBy(name);
  };
  const begin = (offer: string | null) => {
    listens += 1;
    at = ScreenListenId.make(listens);
    say({ _tag: "listen", id: at, offer, language });
  };
  const end = () => {
    hears = false;
    if (at !== null) say({ _tag: "unlisten" });
    at = null;
  };
  const send = (phrase: Float32Array | null) => {
    if (phrase === null || at === null) return;
    const seconds = phrase.length / SCREEN_SPEECH_RATE;
    say({ _tag: "phrase", id: at, seconds, wav: wavOf(phrase, SCREEN_SPEECH_RATE) });
  };

  const stop = (dropped = false) => {
    if (dropped) {
      hears = false;
      letGo.resolve();
    }
    stopping ??= (async () => {
      window.clearTimeout(silence);
      microphone?.stop();
      if (at !== null) say({ _tag: "mute" });
      if (!dropped) send(phrases?.rest() ?? null);
      if (call !== null) {
        if (hears && performance.now() - voiceAt < LAST_WORDS) {
          await Promise.race([after(LAST_WORDS), letGo.promise]);
        }
        await call.hangUp();
      }
      end();
    })();
    return stopping;
  };
  const finish = (why: ListeningEnd) => {
    if (stopping !== null) return;
    void stop();
    ended(why);
  };

  const record = (by: string) => {
    phrases = makePhrases();
    begin(null);
    hears = true;
    isHeardBy(by);
  };

  /** What a call that is on its way or on does with a cue; null while there is none. */
  let cued: Listening["cue"] | null = null;
  const dial = async (track: MediaStreamTrack, account: string) => {
    /** The account that hears, by its name: the one the server had for the call. */
    let by = account;
    let over = false;
    let mine: Call | null = null;
    let began = Number.POSITIVE_INFINITY;
    const dropped = (reason: ScreenRequestFailure) => {
      if (over || stopping !== null) return;
      over = true;
      window.clearTimeout(late);
      cued = null;
      call = null;
      isHeardBy(null);
      void mine?.hangUp();
      end();
      if (performance.now() - began > GOOD_CALL) calledAgain = false;
      const mayCall = !calledAgain;
      calledAgain = true;
      if (!mayCall && hearing.phrases === null) {
        finish(reason);
        return;
      }
      void after(HEARS_AGAIN_AFTER).then(() => {
        if (stopping !== null) return;
        if (mayCall && hearing.live !== null) void dial(track, hearing.live);
        else if (hearing.phrases !== null) record(hearing.phrases);
        else finish(reason);
      });
    };
    const late = window.setTimeout(() => dropped("unavailable"), BEGINS_WITHIN);
    try {
      mine = await offerCall(track, {
        began: () => {
          if (over || stopping !== null) return;
          window.clearTimeout(late);
          began = performance.now();
          hears = true;
          isHeardBy(by);
        },
        reached: (is) => {
          if (over || !hears || stopping !== null) return;
          isHeardBy(is ? by : null);
        },
        heard: (text) => {
          if (over || !hears) return;
          said();
          say({ _tag: "piece", text });
        },
        ended: () => dropped("unavailable"),
      });
    } catch {
      dropped("unavailable");
      return;
    }
    if (over || stopping !== null) {
      void mine.hangUp();
      return;
    }
    call = mine;
    cued = (cue) => {
      switch (cue._tag) {
        case "deaf":
          dropped(cue.reason);
          return;
        case "listening":
          by = cue.account;
          mine?.answered(cue.answer);
          return;
        case "worded":
          return;
      }
    };
    begin(mine.offer);
  };

  void open({
    samples: (piece) => {
      loud = { level: levelOf(piece), at: performance.now() };
      const voiced = isVoice(piece);
      // One piece alone is a knock, or a key.
      const speaks = voiced && wasVoice;
      wasVoice = voiced;
      if (!hears || stopping !== null) return;
      if (speaks) {
        voiceAt = performance.now();
        say({ _tag: "voiced" });
      }
      send(phrases?.take(piece, voiced) ?? null);
    },
    lost: () => finish("lost"),
  }).then((opening) => {
    if (opening._tag === "failed") {
      finish(opening.reason);
      return;
    }
    if (stopping !== null) {
      opening.stop();
      return;
    }
    microphone = opening;
    words();
    if (hearing.live !== null) void dial(opening.track, hearing.live);
    else if (hearing.phrases !== null) record(hearing.phrases);
    else finish("unavailable");
  });

  return {
    level: {
      open: () => ({
        read: () => (reached && performance.now() - loud.at < LEVEL_KEPT ? loud.level : 0),
        close: () => {},
      }),
    },
    hearing: (next) => {
      hearing = next;
      if (phrases !== null && next.phrases !== null && stopping === null) isHeardBy(next.phrases);
    },
    cue: (cue) => {
      if (cue.id !== at || stopping !== null) return;
      if (cued !== null) cued(cue);
      else if (cue._tag === "worded") said();
      // A recording was not written down: what the person says is lost on it.
      else if (cue._tag === "deaf") finish(cue.reason);
    },
    stop,
  };
};
