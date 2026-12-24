// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SCREEN_REQUEST_LENGTH, type ScreenNames, type ScreenSaid } from "@j3-bots/contracts";
import { wordsOf } from "./words.ts";

// What a person says to the bot on their screen, as they say it (decision
// 0195). The words come about a second after they are said, a few at a time,
// and end wherever the person is. Here is what was said, how much of it the bot
// was told, and when it is worth asking with: at the name of something on the
// screen, once what it was told is taken back, and once the person stops. What
// the words mean is for the model alone (`judging.ts`).
//
// Times are the caller's, in ms.

/** How long after the last piece of live words the next may still be on its way. */
const PIECES_APART = 600;
/** How long after they were said words may still come. */
const WORDS_LATE = 1_500;
/** How long a silence is no longer a breath. */
const BREATH = 1_000;
/** How long after its last word an answer is all they say, once their voice has rested too. */
const ANSWERED = 400;
/**
 * How long a voice goes on with no words of it coming before it is taken for
 * the room: they come about a second late, and the first of them later.
 */
const WORDLESS = 2_500;

/** How many new words are worth asking with, and how many when no names are known. */
const WORTH_ASKING = 5;
const WORTH_ASKING_UNNAMED = 3;

/** The ways to say `name` from one of its later words on: "Olívia Barros" for "Excluir Olívia Barros". */
const tailsOf = (name: ReadonlyArray<string>): ReadonlyArray<string> =>
  name.flatMap((_, from) =>
    from === 0 || name.length - from >= 2 ? [name.slice(from).join(" ")] : [],
  );

const CLAUSE_ENDS = /[.,;:?!…—–]\s*$/;

/**
 * The name the end of `said` points at: from its last word back, the one that
 * goes furthest along with what was said from there. None while two go as far.
 */
const pointedAt = (
  said: ReadonlyArray<string>,
  names: ReadonlyArray<ReadonlyArray<string>>,
): string | null => {
  for (let at = said.length - 1; at >= 0; at--) {
    // "de", "em", "the": the start of too many.
    if ((said[at]?.length ?? 0) <= 2) continue;
    let furthest = 0;
    let found: ReadonlyArray<string> | null = null;
    for (const name of names) {
      let along = 0;
      while (along < name.length && name[along] === said[at + along]) along++;
      if (along > furthest) {
        furthest = along;
        found = name;
      } else if (along === furthest) found = null;
    }
    if (found !== null) return found.join(" ");
  }
  return null;
};

/**
 * Where the bot is, for whether to ask it with what was just said: `idle`, at
 * no request; `listening`, waiting for the person to say more; `thinking`, with
 * nothing of its answer here yet; `acting`, at what it answered.
 */
export type TalkStage = "idle" | "listening" | "thinking" | "acting";

/** Some of what was said, and where it begins and ends in all that ever was. */
export interface Stretch {
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

export interface Talk {
  /** The microphone is on: words come `live`, as they are said, or a recording at a time. */
  readonly begin: (live: boolean) => void;
  /** The next of what is heard live, often a part of a word, that much `behind` when it was said, in ms. */
  readonly piece: (text: string, now: number, behind: number) => void;
  /**
   * A recording, which began then, is on its way to be written down, and then
   * what it said: nothing, when it could not be.
   */
  readonly recorded: (began: number) => void;
  readonly phrase: (text: string) => void;
  /** A voice is heard right now, or words are still to come: `behind` is how long ago what is heard now was said, in ms. */
  readonly voiced: (now: number, behind: number) => void;
  /** Nothing hears the microphone any more: only what was recorded is still to come. */
  readonly end: () => void;
  /** What can be pressed on the screen. */
  readonly named: (names: ScreenNames) => void;
  readonly speaking: (now: number) => boolean;
  /** When the person will have stopped, if nothing more is heard. */
  readonly restsAt: () => number;
  /** What was said since the request began. */
  readonly words: () => string;
  /** The same as it is judged, or only what the bot was not told with `since`; null when that holds no words. */
  readonly said: (of: "all" | "since") => Stretch | null;
  /** What of it the bot was told. */
  readonly told: () => string;
  /** Whether the bot is to be asked, or asked again, with what was said. */
  readonly asks: (stage: TalkStage, now: number) => boolean;
  /** What of the things on the screen the end of `said` names, by its words; the thing is null when several have them. */
  readonly pointed: (
    said: string,
  ) => { readonly words: string; readonly thing: ScreenNames[number] | null } | null;
  /** A question, or a step left to them, shows from now on: what they say next may answer it. */
  readonly asked: (now: number) => void;
  /** What they said since, and before it without the bot having been told; null when neither holds words. */
  readonly answer: () => (Stretch & { readonly before: string }) | null;
  /** When what they said is all of an answer, unless more comes first. */
  readonly sureAt: () => number;
  /** What was said until now has served: it is nothing new to the bot. */
  readonly settle: () => void;
  /** Whether there are words the bot was not told. */
  readonly fresh: () => boolean;
  /** What was said until `to` takes back what they asked for. */
  readonly takeBack: (to: number) => void;
  /** Whether what the bot was told was taken back since. */
  readonly takenBack: () => boolean;
  /** What to tell the bot, which then knows it; null for nothing new. `unanswered` when a question went with what they said. */
  readonly tell: (now: number, unanswered: boolean) => ScreenSaid | null;
  /** The bot never got what it was last told: that is new to it again. */
  readonly untell: () => void;
  /** The bot is asked anew: all that was said is new to it. */
  readonly renew: () => void;
  /** The request is done with: what comes, and what the bot was not told, is another. */
  readonly next: () => void;
  /** Forgets all that was said. */
  readonly clear: () => void;
  /** The same, with what was said until now and is still to come. */
  readonly void: (now: number) => void;
}

export const makeTalk = (): Talk => {
  let live = true;
  let places: ScreenNames = [];
  let names: ReadonlyArray<ReadonlyArray<string>> = [];
  /** All that was said since the request began, and how much of it the bot was told. */
  let text = "";
  let told = "";
  /** How much was said before all of that, so that a place in it stays the same one. */
  let base = 0;
  /** Until where what was asked for is taken back, and until where that is no more news to the bot. */
  let backTo = 0;
  let servedTo = 0;
  let toldOver = true;
  /** Both as they were before it was last told. */
  let lastTold = { told, over: toldOver };
  let lastPiece = Number.NEGATIVE_INFINITY;
  let lastVoice = Number.NEGATIVE_INFINITY;
  let voiceBegan = Number.NEGATIVE_INFINITY;
  /** How far behind what is heard was, as a voice last was. */
  let late = 0;
  /** Recordings still being written down, and those before them whose words no longer count. */
  let unwritten = 0;
  let voided = 0;
  /** What was said before this no longer counts, whenever it comes. */
  let voidedAt = Number.NEGATIVE_INFINITY;
  /** When the last question came up, the words said before it, and the recordings of such still to come. */
  let askedOn = Number.POSITIVE_INFINITY;
  let beforeAsked = 0;
  let unwrittenBefore = 0;

  const hasWords = (said: string) => /[\p{L}\p{N}]/u.test(said);
  /** The words from the first of them on: what the live voice puts before it ends what came earlier. */
  const clean = (said: string) => said.replace(/^[^\p{L}\p{N}]+/u, "").trimEnd();
  const end = () => base + text.length;
  const restsAt = () =>
    Math.max(
      lastPiece + PIECES_APART,
      live
        ? Math.min(lastVoice + BREATH, Math.max(lastPiece, voiceBegan) + WORDLESS + late)
        : lastVoice + BREATH,
    );
  const speaking = (now: number) => unwritten > 0 || now < restsAt();
  const fresh = () => hasWords(text.slice(told.length));
  const takenBack = () => fresh() && backTo > Math.max(servedTo, base + told.length);
  /** Whether live words that would come `at` that time, were nothing behind, were said before the question. */
  const isBeforeAsked = (at: number) =>
    at < (voiceBegan >= askedOn ? voiceBegan + WORDS_LATE - BREATH : askedOn + WORDS_LATE);
  /** Leaves only the end of what was said, from `at` on, all of it new to the bot. */
  const forget = (at: number) => {
    beforeAsked = Math.max(0, beforeAsked - at);
    base += at;
    text = text.slice(at);
    told = "";
    toldOver = true;
    lastTold = { told, over: toldOver };
  };

  return {
    begin: (asSaid) => {
      live = asSaid;
    },
    piece: (more, now, behind) => {
      if (now - behind < voidedAt + WORDS_LATE) return;
      text += more;
      lastPiece = now;
      if (isBeforeAsked(now - behind)) beforeAsked = text.length;
    },
    recorded: (began) => {
      if (began < voidedAt) voided += 1;
      else {
        unwritten += 1;
        if (began < askedOn) unwrittenBefore += 1;
      }
    },
    phrase: (said) => {
      if (voided > 0) {
        voided -= 1;
        return;
      }
      unwritten -= 1;
      // Each is a clause of its own, however it was written down.
      if (said !== "") text += hasWords(text) && !CLAUSE_ENDS.test(text) ? `, ${said}` : ` ${said}`;
      if (unwrittenBefore > 0) {
        unwrittenBefore -= 1;
        beforeAsked = text.length;
      }
    },
    voiced: (now, behind) => {
      if (now - lastVoice > BREATH) voiceBegan = now - behind;
      lastVoice = now;
      late = behind;
    },
    end: () => {
      lastPiece = Number.NEGATIVE_INFINITY;
      lastVoice = Number.NEGATIVE_INFINITY;
    },
    named: (now) => {
      places = now;
      // Once each: two of one name would leave none that goes furthest.
      names = [...new Set(now.flatMap(({ name }) => tailsOf(wordsOf(name))))].map((name) =>
        name.split(" "),
      );
    },
    speaking,
    restsAt,
    words: () => clean(text),
    said: (of) => {
      const from = of === "all" ? 0 : told.length;
      const said = clean(text.slice(from));
      return said === "" ? null : { text: said, from: base + from, to: end() };
    },
    told: () => clean(told),
    asks: (stage, now) => {
      if (stage !== "idle" && takenBack()) return true;
      if (stage === "acting") return false;
      const stopped = !speaking(now);
      if (stage === "listening" && stopped) return true;
      if (!fresh()) return false;
      const said = wordsOf(text);
      const known = wordsOf(told);
      const name = pointedAt(said, names);
      if (name !== null && name !== pointedAt(known, names)) return true;
      if (stage === "thinking") return false;
      const worth = names.length > 0 ? WORTH_ASKING : WORTH_ASKING_UNNAMED;
      return stopped || said.length - known.length >= worth;
    },
    pointed: (said) => {
      const words = pointedAt(wordsOf(said), names);
      if (words === null) return null;
      const [thing, other] = places.filter(({ name }) => tailsOf(wordsOf(name)).includes(words));
      return { words, thing: thing !== undefined && other === undefined ? thing : null };
    },
    asked: (now) => {
      askedOn = now;
      beforeAsked = text.length;
      unwrittenBefore = unwritten;
    },
    answer: () => {
      const from = Math.max(told.length, beforeAsked);
      const said = clean(text.slice(from));
      const before = clean(text.slice(told.length, from));
      return said === "" && before === ""
        ? null
        : { text: said, before, from: base + from, to: end() };
    },
    sureAt: () => {
      if (unwritten > 0) return Number.POSITIVE_INFINITY;
      return live
        ? // A room may never be still.
          Math.max(
            lastPiece + ANSWERED,
            Math.min(lastVoice + BREATH, lastPiece + WORDS_LATE + late),
          )
        : lastVoice + BREATH;
    },
    settle: () => {
      // What they said before the question, and the bot was not told, is still new to it.
      // Whether they had stopped is as it was last told: a bot told that they speak on waits for
      // their words, and asks again and again until it knows there are none.
      const kept = hasWords(text.slice(told.length, beforeAsked)) ? beforeAsked : told.length;
      base += text.length - kept;
      text = text.slice(0, kept);
      beforeAsked = Math.min(beforeAsked, kept);
      lastPiece = Number.NEGATIVE_INFINITY;
      lastVoice = Number.NEGATIVE_INFINITY;
    },
    fresh,
    takeBack: (to) => {
      backTo = Math.max(backTo, to);
    },
    takenBack,
    tell: (now, unanswered) => {
      const over = !speaking(now);
      if (!hasWords(text) || (!fresh() && over === toldOver && told !== "")) return null;
      lastTold = { told, over: toldOver };
      told = text;
      toldOver = over;
      const cut = (said: string) => clean(said).slice(-MAX_SCREEN_REQUEST_LENGTH).trim();
      return { text: cut(text), over, since: unanswered ? cut(text.slice(beforeAsked)) : null };
    },
    untell: () => {
      ({ told, over: toldOver } = lastTold);
    },
    renew: () => {
      forget(0);
      servedTo = end();
    },
    next: () => forget(told.length),
    clear: () => forget(text.length),
    void: (now) => {
      forget(text.length);
      voided += unwritten;
      unwritten = 0;
      unwrittenBefore = 0;
      voidedAt = now;
    },
  };
};
