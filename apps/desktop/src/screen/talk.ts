// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Language,
  MAX_SCREEN_REQUEST_LENGTH,
  type ScreenNames,
  type ScreenSaid,
} from "@j3-bots/contracts";
import { answerIn } from "./answer.ts";
import { asksPress, LEADS, type Place, pressIn, wordsOf } from "./press.ts";

// What a person says to the bot on their screen, as they say it (decision
// 0195). The words come about a second after they are said, a few at a time,
// and end wherever the person is. Here is what they mean for when the bot is
// asked: at the name of something on the screen, at a word that takes back
// what came before it, and once the person stops. What the words ask for is
// for the model alone.
//
// Times are the caller's, in ms.

/** How long after the last piece of live words the next may still be on its way. */
const PIECES_APART = 600;
/** How long after they were said words may still come. */
const WORDS_LATE = 1_500;
/** How long a silence is no longer a breath. */
const BREATH = 1_000;
/** How long after its last word a yes or a no is all they say, once their voice has rested too. */
const ANSWERED = 400;
/**
 * How long a voice goes on with no words of it coming before it is taken for
 * the room: they come about a second late, and the first of them later.
 */
const WORDLESS = 2_500;

/** How many new words are worth asking with, and how many when no names are known. */
const WORTH_ASKING = 5;
const WORTH_ASKING_UNNAMED = 3;

/** What, at the start of a clause, takes back what was said before it. */
const TAKES_BACK: Readonly<Record<Language, RegExp>> = {
  en: clauseStart("no", "wait", "stop", "sorry", "hold on", "actually", "i mean"),
  // Not "no", which here is "in the".
  "pt-BR": clauseStart(
    "não",
    "nao",
    "espera",
    "peraí",
    "para",
    "pare",
    "desculpa",
    "quer dizer",
    "na verdade",
    "aliás",
  ),
};

/**
 * What takes back all that came before it, so that only what follows still
 * holds: a "no" that stands alone, as "não clica em" is one of what follows.
 */
const AMENDS: Readonly<Record<Language, RegExp>> = {
  en: amendsWith("no|wait|stop|hold on", "sorry|actually|i mean"),
  "pt-BR": amendsWith("não|nao|espera|peraí|para|pare", "desculpa|quer dizer|na verdade|aliás"),
};

function amendsWith(alone: string, always: string): RegExp {
  const ends = "(?=\\s*(?:[.,;:?!…—–]|$))";
  return new RegExp(
    `(?:^|[.,;:?!…—–]| -)\\s*(?:(?:${alone})${ends}|(?:${always})(?![\\p{L}\\p{N}]))`,
    "giu",
  );
}

function clauseStart(...words: ReadonlyArray<string>): RegExp {
  return new RegExp(`(?:^|[.,;:?!…—–]| -) *(?:${words.join("|")})(?![\\p{L}\\p{N}])`, "giu");
}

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

export interface Talk {
  /** The microphone is on: words come `live`, as they are said, or a recording at a time. */
  readonly begin: (language: Language, live: boolean) => void;
  /** The next of what is heard live, often a part of a word. */
  readonly piece: (text: string, now: number) => void;
  /**
   * A recording, which began then, is on its way to be written down, and then
   * what it said: nothing, when it could not be.
   */
  readonly recorded: (began: number) => void;
  readonly phrase: (text: string) => void;
  /** A voice is heard right now. */
  readonly voiced: (now: number) => void;
  /** Nothing hears the microphone any more: only what was recorded is still to come. */
  readonly end: () => void;
  /** What can be pressed on the screen: all of it, once `whole`. */
  readonly named: (names: ScreenNames, whole: boolean) => void;
  readonly speaking: (now: number) => boolean;
  /** When the person will have stopped, if nothing more is heard. */
  readonly restsAt: () => number;
  /** What was said since the request began. */
  readonly words: () => string;
  /** Whether the bot is to be asked, or asked again, with what was said. */
  readonly asks: (stage: TalkStage, now: number) => boolean;
  /**
   * What all they said since the request began, or since the bot was last
   * told with `since`, or what they wrote, asks to be pressed; null when it asks for
   * anything else or leaves a doubt.
   */
  readonly press: (of: "all" | "since" | { readonly written: string }, now: number) => Place | null;
  /** A question, or a step left to them, shows from now on: what they say next may answer it. */
  readonly asked: (now: number) => void;
  /**
   * The answer in what they said since: to `question`, or, with none, that they
   * did their step. It holds once it is `sureAt` and nothing more came; null for
   * no words yet, or for words that say more.
   */
  readonly answers: (
    question: string | null,
  ) => { readonly yes: boolean; readonly sureAt: number } | null;
  /** What was said until now has served: it is nothing new to the bot. */
  readonly settle: () => void;
  /** Whether there are words the bot was not told. */
  readonly fresh: () => boolean;
  /** Whether what the bot was told was taken back since. */
  readonly takenBack: () => boolean;
  /** Whether the bot was last told all of what was said, the person having stopped. */
  readonly whole: () => boolean;
  /** What to tell the bot, which then knows it; null for nothing new. */
  readonly tell: (now: number) => ScreenSaid | null;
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
  let language: Language = "en";
  let live = true;
  let places: ScreenNames = [];
  let isWhole = false;
  let names: ReadonlyArray<ReadonlyArray<string>> = [];
  /** All that was said since the request began, and how much of it the bot was told. */
  let text = "";
  let told = "";
  let toldBefore = "";
  let toldOver = true;
  let lastPiece = Number.NEGATIVE_INFINITY;
  let lastVoice = Number.NEGATIVE_INFINITY;
  let voiceBegan = Number.NEGATIVE_INFINITY;
  /** Recordings still being written down, and those before them whose words no longer count. */
  let unwritten = 0;
  let voided = 0;
  /** What was said before this no longer counts, whenever it comes. */
  let voidedAt = Number.NEGATIVE_INFINITY;
  /** When the last question came up, the words said before it, and the recordings of such still to come. */
  let askedOn = Number.POSITIVE_INFINITY;
  let beforeAsked = 0;
  let unwrittenBefore = 0;

  /** How many words that take back were in it when the bot was to be asked anew: they are part of what it is asked. */
  let served = 0;

  const backsIn = (said: string) => said.match(TAKES_BACK[language])?.length ?? 0;
  const hasWords = (said: string) => /[\p{L}\p{N}]/u.test(said);
  /** The words from the first of them on: what the live voice puts before it ends what came earlier. */
  const shown = () => text.replace(/^[^\p{L}\p{N}]+/u, "").trimEnd();
  const restsAt = () =>
    Math.max(
      lastPiece + PIECES_APART,
      live
        ? Math.min(lastVoice + BREATH, Math.max(lastPiece, voiceBegan) + WORDLESS)
        : lastVoice + BREATH,
    );
  const speaking = (now: number) => unwritten > 0 || now < restsAt();
  const fresh = () => hasWords(text.slice(told.length));
  const takenBack = () => fresh() && backsIn(text) > Math.max(served, backsIn(told));
  /** Whether live words that come `now` were said before the question: they come late. */
  const isBeforeAsked = (now: number) =>
    now < (voiceBegan >= askedOn ? voiceBegan + WORDS_LATE - BREATH : askedOn + WORDS_LATE);
  /** How many words there are but for the courtesy before them, which asks nothing yet. */
  const worthOf = (words: ReadonlyArray<string>) => {
    const from = words.findIndex((word) => !LEADS[language].has(word));
    return from === -1 ? 0 : words.length - from;
  };
  const forget = (said: string) => {
    beforeAsked = Math.max(0, beforeAsked - (text.length - said.length));
    text = said;
    told = "";
    toldBefore = "";
    toldOver = true;
    served = 0;
  };

  return {
    begin: (spoken, asSaid) => {
      language = spoken;
      live = asSaid;
    },
    piece: (more, now) => {
      if (now < voidedAt + WORDS_LATE) return;
      text += more;
      lastPiece = now;
      if (isBeforeAsked(now)) beforeAsked = text.length;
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
    voiced: (now) => {
      if (now - lastVoice > BREATH) voiceBegan = now;
      lastVoice = now;
    },
    end: () => {
      lastPiece = Number.NEGATIVE_INFINITY;
      lastVoice = Number.NEGATIVE_INFINITY;
    },
    named: (now, whole) => {
      places = now;
      isWhole = whole;
      // Once each: two of one name would leave none that goes furthest.
      names = [...new Set(now.flatMap(({ name }) => tailsOf(wordsOf(name))))].map((name) =>
        name.split(" "),
      );
    },
    speaking,
    restsAt,
    words: shown,
    asks: (stage, now) => {
      if (stage !== "idle" && takenBack()) return true;
      if (stage === "acting") return false;
      const stopped = !speaking(now);
      if (stage === "listening" && stopped) return true;
      if (!fresh()) return false;
      const said = wordsOf(text);
      const before = wordsOf(told);
      const name = pointedAt(said, names);
      if (name !== null && name !== pointedAt(before, names)) return true;
      if (stage === "thinking") return false;
      const worth = names.length > 0 ? WORTH_ASKING : WORTH_ASKING_UNNAMED;
      return stopped || worthOf(said) - worthOf(before) >= worth;
    },
    press: (of, now) => {
      const isWritten = typeof of === "object";
      const said = isWritten ? of.written : of === "all" ? text : text.slice(told.length);
      const over = isWritten || !speaking(now);
      const back = isWritten ? undefined : [...said.matchAll(AMENDS[language])].at(-1);
      const from = back === undefined ? 0 : back.index + back[0].length;
      // Taken back with nothing in its place: "por favor, não clica ainda".
      if (!isWritten && backsIn(said.slice(from)) > 0) return null;
      const before = isWritten ? "" : text.slice(0, text.length - said.length + from);
      const amends = back !== undefined && asksPress(before, language);
      return pressIn(said.slice(from), {
        language,
        names: places,
        whole: isWhole,
        over,
        amends,
      });
    },
    asked: (now) => {
      askedOn = now;
      beforeAsked = text.length;
      unwrittenBefore = unwritten;
    },
    answers: (question) => {
      const answer = answerIn(text.slice(beforeAsked), { language, question });
      if (answer === null) return null;
      const sureAt =
        unwritten > 0
          ? Number.POSITIVE_INFINITY
          : live
            ? // A room may never be still.
              Math.max(lastPiece + ANSWERED, Math.min(lastVoice + BREATH, lastPiece + WORDS_LATE))
            : lastVoice + BREATH;
      return { yes: answer === "yes", sureAt };
    },
    settle: () => {
      // What they said before the question, and the bot was not told, is still new to it.
      if (worthOf(wordsOf(text.slice(told.length, beforeAsked))) > 0) {
        text = text.slice(0, beforeAsked);
      } else {
        told = text;
        toldOver = true;
      }
      lastPiece = Number.NEGATIVE_INFINITY;
      lastVoice = Number.NEGATIVE_INFINITY;
    },
    fresh,
    takenBack,
    whole: () => toldOver,
    tell: (now) => {
      const over = !speaking(now);
      if (!hasWords(text) || (!fresh() && over === toldOver && told !== "")) return null;
      toldBefore = told;
      told = text;
      toldOver = over;
      return { text: shown().slice(-MAX_SCREEN_REQUEST_LENGTH).trim(), over };
    },
    untell: () => {
      told = toldBefore;
    },
    renew: () => {
      forget(text);
      served = backsIn(text);
    },
    next: () => forget(text.slice(told.length)),
    clear: () => forget(""),
    void: (now) => {
      forget("");
      voided += unwritten;
      unwritten = 0;
      unwrittenBefore = 0;
      voidedAt = now;
    },
  };
};
