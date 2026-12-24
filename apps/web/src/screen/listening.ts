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
import type { Level } from "../record/level";
import type { HeldMicrophone, OpenHeld } from "./heldMicrophone";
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
/** How often it looks whether what was said before has all been given to the call. */
const CATCHING_UP = 100;
/** How long a piece of sound is. */
const PIECE = 100;
/** How many pieces of what they said are kept for a recording, where no call takes it: half a minute. */
const WAITING = 30_000 / PIECE;
/** A piece of sound older than this says nothing of now. */
const LEVEL_KEPT = 2.5 * PIECE;

/** Why it no longer listens: `lost` is the microphone unplugged, or changed for another. */
export type ListeningEnd = MicrophoneFailure | ScreenRequestFailure | "silence" | "lost";

export interface Listening {
  /** How loud it is now, once what is said is not lost. */
  readonly level: Level;
  /** What there is to hear the person has changed: what is called or recorded from now on goes there. */
  readonly hearing: (hearing: ScreenHearing) => void;
  /** What the app says of the call, or of a recording. */
  readonly cue: (cue: Exclude<ScreenEarsCue, { readonly _tag: "hush" | "unsaid" }>) => void;
  /** Forgets what was said and nothing heard yet, and goes on listening. */
  readonly forget: () => void;
  /**
   * Lets the microphone go at once, and resolves when nothing hears it any
   * more. What was said still counts, even what nothing heard yet, unless it
   * is `dropped`, which may be said later too.
   */
  readonly stop: (dropped?: boolean) => Promise<void>;
}

/** Where what the person says goes now. */
interface HeardNow {
  /** What hears them, by its name; null while nothing does yet. */
  readonly by: string | null;
  /** Nothing they say is lost: it is heard, or kept until it is. */
  readonly takes: boolean;
}

export interface ListeningOptions {
  /** Null while it is not known yet: the microphone opens, and what they say is kept. */
  readonly hearing: ScreenHearing | null;
  readonly language: Language;
  readonly open: OpenHeld;
  readonly call: OfferCall;
  readonly say: (said: ScreenBarSaid) => void;
  readonly heard: (now: HeardNow) => void;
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
  heard: tell,
  worded,
  ended,
}: ListeningOptions): Listening => {
  const isVoice = makeVoiceFinder();
  let hearing = first;
  let microphone: HeldMicrophone | null = null;
  /** What was said that no call was given yet, for a recording. */
  let waiting: Array<{ readonly piece: Float32Array; readonly voiced: boolean }> = [];
  let stopping: Promise<void> | null = null;
  /** The microphone is off, and what was said before anything heard it still waits for what does. */
  let unheard = false;
  const heardAtLast = Promise.withResolvers<void>();
  /** Whether what is called or recorded is still for something. */
  const goesOn = () => stopping === null || unheard;
  const letGo = Promise.withResolvers<void>();
  /** Its words count, and those still to come once the microphone is off. */
  let hears = false;
  /** Nothing that is said right now is lost. */
  let takes = false;
  let call: Call | null = null;
  let phrases: Phrases | null = null;
  let calledAgain = false;
  /** What the app was told to have the person heard with, until it is told that has ended. */
  let at: ScreenListenId | null = null;
  let loud = { level: 0, at: Number.NEGATIVE_INFINITY };
  let voiceAt = Number.NEGATIVE_INFINITY;
  let wasVoice = false;
  let silence: number | undefined;
  /** How far behind the call was lately, in ms, and when. */
  let behinds: ReadonlyArray<{ readonly at: number; readonly ms: number }> = [];

  /** How far behind what the call hears is, in ms; nothing while that is not known. */
  const behindNow = () => {
    const ms = (microphone?.behind() ?? 0) * 1_000;
    return Number.isFinite(ms) ? ms : 0;
  };
  const seeBehind = () => {
    const now = performance.now();
    behinds = [...behinds.filter(({ at }) => now - at < LAST_WORDS), { at: now, ms: behindNow() }];
  };
  /** The most a word that comes now was behind as it was heard: words take a while to come, and a silence is left out at once. */
  const wordsBehind = () => Math.max(behindNow(), ...behinds.map(({ ms }) => ms));
  /** They speak, or words of theirs are still to come. */
  const sayVoiced = () => say({ _tag: "voiced", behind: behindNow() });

  const words = () => {
    window.clearTimeout(silence);
    silence = window.setTimeout(() => finish("silence"), NO_WORDS_FOR);
  };
  const said = () => {
    if (stopping !== null) return;
    words();
    worded();
  };
  const now = (next: HeardNow) => {
    ({ takes } = next);
    tell(next);
  };
  const begin = (offer: string | null) => {
    listens += 1;
    at = ScreenListenId.make(listens);
    say({ _tag: "listen", id: at, offer, language });
    if (stopping !== null) say({ _tag: "mute" });
  };
  const end = () => {
    hears = false;
    if (at !== null) say({ _tag: "unlisten" });
    at = null;
  };
  /** Sends a recording that ended `behind` ms ago. */
  const send = (phrase: Float32Array | null, behind = 0) => {
    if (phrase === null || at === null) return;
    const seconds = phrase.length / SCREEN_SPEECH_RATE;
    say({ _tag: "phrase", id: at, seconds, behind, wav: wavOf(phrase, SCREEN_SPEECH_RATE) });
  };

  const stop = (dropped = false) => {
    if (dropped) {
      hears = false;
      // A call takes a while to end, and hears nothing more of it.
      microphone?.hold();
      letGo.resolve();
    }
    stopping ??= (async () => {
      window.clearTimeout(silence);
      microphone?.stop();
      if (at !== null) say({ _tag: "mute" });
      if (!dropped) send(phrases?.rest() ?? null);
      if (!dropped && !hears && waiting.some(({ voiced }) => voiced)) {
        unheard = true;
        await Promise.race([heardAtLast.promise, after(BEGINS_WITHIN), letGo.promise]);
        unheard = false;
      }
      if (call !== null) {
        // What was said before the call began may still be on its way into it.
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- what ends the call sets it meanwhile
        while (hears && (microphone?.behind() ?? 0) > 0) {
          voiceAt = performance.now();
          seeBehind();
          // Its words are still to come: the person has not stopped, for the bot.
          sayVoiced();
          await Promise.race([after(CATCHING_UP), letGo.promise]);
        }
        if (hears && performance.now() - voiceAt < LAST_WORDS) {
          await Promise.race([after(LAST_WORDS), letGo.promise]);
        }
        await call.hangUp();
      }
      microphone?.close();
      end();
    })();
    return stopping;
  };
  const finish = (why: ListeningEnd) => {
    heardAtLast.resolve();
    if (stopping !== null) return;
    void stop();
    ended(why);
  };

  const record = (by: string) => {
    phrases = makePhrases();
    begin(null);
    hears = true;
    now({ by, takes: true });
    for (const [nth, { piece, voiced }] of waiting.entries()) {
      send(phrases.take(piece, voiced), (waiting.length - 1 - nth) * PIECE);
    }
    waiting = [];
    if (stopping !== null) send(phrases.rest());
    heardAtLast.resolve();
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
      if (over || !goesOn()) return;
      over = true;
      window.clearTimeout(late);
      cued = null;
      call = null;
      if (hears) {
        // Only what the call was not given is for what comes after it.
        const left = Math.min(waiting.length, ((microphone?.behind() ?? 0) * 1_000) / PIECE);
        waiting = waiting.slice(waiting.length - Math.ceil(left));
      }
      hears = false;
      microphone?.hold();
      now({ by: null, takes: true });
      void mine?.hangUp();
      end();
      if (performance.now() - began > GOOD_CALL) calledAgain = false;
      const mayCall = !calledAgain;
      calledAgain = true;
      if (!mayCall && (hearing?.phrases ?? null) === null) {
        finish(reason);
        return;
      }
      void after(HEARS_AGAIN_AFTER).then(() => {
        if (!goesOn()) return;
        if (mayCall && hearing !== null && hearing.live !== null) void dial(track, hearing.live);
        else if (hearing !== null && hearing.phrases !== null) record(hearing.phrases);
        else finish(reason);
      });
    };
    const late = window.setTimeout(() => dropped("unavailable"), BEGINS_WITHIN);
    try {
      mine = await offerCall(track, {
        began: () => {
          if (over || !goesOn()) return;
          window.clearTimeout(late);
          began = performance.now();
          hears = true;
          microphone?.play();
          now({ by, takes: true });
          heardAtLast.resolve();
        },
        reached: (is) => {
          if (over || !hears || stopping !== null) return;
          now({ by: is ? by : null, takes: is });
        },
        heard: (text) => {
          if (over || !hears) return;
          said();
          say({ _tag: "piece", text, behind: wordsBehind() });
        },
        ended: () => dropped("unavailable"),
      });
    } catch {
      dropped("unavailable");
      return;
    }
    if (over || !goesOn()) {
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
      if (stopping !== null) return;
      const behind = (microphone?.behind() ?? 0) > 0;
      if (hears && !behind) waiting = [];
      else {
        waiting.push({ piece, voiced });
        if (waiting.length > WAITING) waiting.shift();
      }
      if (!hears) return;
      seeBehind();
      // Of what was said before, the words are still on their way.
      if (speaks || behind) {
        voiceAt = performance.now();
        sayVoiced();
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
      opening.close();
      return;
    }
    microphone = opening;
    now({ by: null, takes: true });
    words();
    begins();
  });

  /** Has what is said heard, once the microphone is open and it is known by what. */
  let begun = false;
  const begins = () => {
    if (begun || microphone === null || hearing === null || !goesOn()) return;
    begun = true;
    if (hearing.live !== null) void dial(microphone.track, hearing.live);
    else if (hearing.phrases !== null) record(hearing.phrases);
    else finish("unavailable");
  };

  return {
    level: {
      open: () => ({
        read: () => (takes && performance.now() - loud.at < LEVEL_KEPT ? loud.level : 0),
        close: () => {},
      }),
    },
    hearing: (next) => {
      hearing = next;
      begins();
      if (phrases !== null && next.phrases !== null && stopping === null) {
        now({ by: next.phrases, takes: true });
      }
    },
    cue: (cue) => {
      if (cue.id !== at || !goesOn()) return;
      if (cued !== null) cued(cue);
      else if (cue._tag === "worded") said();
      // A recording was not written down: what the person says is lost on it.
      else if (cue._tag === "deaf") finish(cue.reason);
    },
    forget: () => {
      waiting = [];
      microphone?.drop();
    },
    stop,
  };
};
