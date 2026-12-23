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
    no: setOf("no nope not don t never cancel stop leave"),
    done: setOf("done ready finished did ok okay"),
    along: setOf("please ahead it that i s now just can so all have of and them him her"),
  },
  "pt-BR": {
    yes: setOf(
      "sim pode podes claro confirma confirmo confirmar confirmado ok okay beleza manda faz faca aham uhum exato quero positivo bora blz",
    ),
    no: setOf("nao cancela cancelar nunca negativo deixa para"),
    done: setOf("pronto feito fiz terminei acabei ok okay"),
    along: setOf(
      "por favor ser ir fazer isso certo vai mandar pra pro ele ela mesmo bom com certeza agora la e entao eu ja ta que precisa seguir voce esta aqui",
    ),
  },
};

/** How much of a word is the same in all its forms: "enviar" and "envio". */
const STEM = 4;

/**
 * What `said` answers: to `question`, or, with none, whether they did what was
 * theirs to do. Null when it says anything more, or both.
 */
export const answerIn = (
  said: string,
  { language, question }: { readonly language: Language; readonly question: string | null },
): "yes" | "no" | null => {
  // Asked back, as "pode excluir?". A mark before the first word ends what came earlier.
  if (/[\p{L}\p{N}][^\p{L}\p{N}]*\?/u.test(said)) return null;
  const { yes, no, done, along } = WORDS[language];
  const says = question === null ? done : yes;
  // "Pode excluir", to "Excluo o arquivo?".
  const asked = wordsOf(question ?? "").filter((word) => word.length >= STEM);
  const isAsked = (word: string) =>
    word.length >= STEM && asked.some((its) => its.startsWith(word.slice(0, STEM)));
  const known = (word: string) =>
    says.has(word) || no.has(word) || along.has(word) || isAsked(word);
  let answer: "yes" | "no" | null = null;
  // "Não pode" is one no; "não, pode" is a no and a yes.
  for (const clause of said.split(/[.,;:?!…—–]/)) {
    const words = wordsOf(clause);
    if (!words.every(known)) return null;
    const against = words.filter((word) => no.has(word));
    // "Pode cancelar", to "Cancelo a assinatura?".
    if (against.length > 0 && against.every(isAsked)) return null;
    const its = against.length > 0 ? "no" : words.some((word) => says.has(word)) ? "yes" : null;
    if (its === null) continue;
    if (answer !== null && answer !== its) return null;
    answer = its;
  }
  return question === null && answer === "no" ? null : answer;
};
