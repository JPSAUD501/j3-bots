// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import { wordsOf } from "./press.ts";

// A yes or a no said aloud to what the bot asks, and a "done" said to the step
// it left to the person (decision 0195). The app takes only words that say
// that and nothing else; all other words are for the model.

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(" "));

interface Words {
  readonly yes: ReadonlySet<string>;
  readonly no: ReadonlySet<string>;
  readonly done: ReadonlySet<string>;
  /** What goes with any of them and changes none. */
  readonly along: ReadonlySet<string>;
}

const WORDS: Readonly<Record<Language, Words>> = {
  en: {
    yes: setOf(
      "yes yeah yep yup sure ok okay go do confirm confirmed correct absolutely definitely right course",
    ),
    no: setOf("no nope not don never cancel stop leave"),
    done: setOf("done ready finished did ok okay"),
    along: setOf("please ahead it that i t s now just can you want is so all have of and"),
  },
  "pt-BR": {
    yes: setOf(
      "sim pode podes claro isso confirma confirmo confirmar confirmado ok okay beleza certo vai manda faz faca aham uhum exato quero positivo bora blz ta certeza",
    ),
    no: setOf("nao cancela cancelar nunca negativo deixa para"),
    done: setOf("pronto feito fiz terminei acabei ok okay"),
    along: setOf(
      "por favor ser ir fazer mesmo bom com certeza agora la e entao eu ja ta que precisa seguir voce esta aqui",
    ),
  },
};

/** How much of a word is the same in all its forms: "excluir" and "excluo". */
const STEM = 5;

/**
 * What `said` answers: to `question`, or, with none, whether they did what was
 * theirs to do. Null when it says anything more, or both.
 */
export const answerIn = (
  said: string,
  { language, question }: { readonly language: Language; readonly question: string | null },
): "yes" | "no" | null => {
  const { yes, no, done, along } = WORDS[language];
  const says = question === null ? done : yes;
  // "Pode excluir", to "Excluo o arquivo?".
  const asked = wordsOf(question ?? "").filter((word) => word.length >= STEM);
  const known = (word: string) =>
    says.has(word) ||
    no.has(word) ||
    along.has(word) ||
    asked.some((its) => its.startsWith(word.slice(0, STEM)) && word.length >= STEM);
  let answer: "yes" | "no" | null = null;
  // "Não pode" is one no; "não, pode" is a no and a yes.
  for (const clause of said.split(/[.,;:?!…—–]/)) {
    const words = wordsOf(clause);
    if (!words.every(known)) return null;
    const its = words.some((word) => no.has(word))
      ? "no"
      : words.some((word) => says.has(word))
        ? "yes"
        : null;
    if (its === null) continue;
    if (answer !== null && answer !== its) return null;
    answer = its;
  }
  return question === null && answer === "no" ? null : answer;
};
