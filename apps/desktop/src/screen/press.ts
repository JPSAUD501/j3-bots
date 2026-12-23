// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language, ScreenNames, ScreenPoint } from "@j3-bots/contracts";

// What asks for nothing but one press of a thing whose place is known: "clica
// em Pedidos". The app does that itself, the moment the name is whole
// (decision 0195), and the model sees what came of it. Everything else, and
// all that leaves any doubt, is for the model alone.

/** The words of `text` alone, without case or accents. */
export const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(" "));

/** What may come before the verb, and between it and the name: it asks for nothing by itself. */
export const LEADS: Readonly<Record<Language, ReadonlySet<string>>> = {
  en: setOf("please now then ok okay so and can could you just look i want would like to"),
  "pt-BR": setOf(
    "por favor agora entao ok ai e depois so pode voce olha eu quero queria gostaria que vai",
  ),
};
const VERBS: Readonly<Record<Language, ReadonlySet<string>>> = {
  en: setOf("click press tap open go"),
  // "Fica em" is how "clica em" is often heard.
  "pt-BR": setOf(
    "clica clique clicar clicasse aperta aperte apertar apertasse abre abra abrir abrisse fica entra entre entrar",
  ),
};
const LINKS: Readonly<Record<Language, ReadonlySet<string>>> = {
  en: setOf("on at the there here in to button tab menu link icon"),
  "pt-BR": setOf("em no na o a ali la aqui ai botao aba menu link icone de do da"),
};
/** What may follow the name and leaves it as it is: courtesy, or another step. */
const AFTER: Readonly<Record<Language, ReadonlySet<string>>> = {
  en: setOf("please and then"),
  // "Por" is the start of "por favor", and of "por último". "Depois" alone is "after".
  "pt-BR": setOf("por e"),
};
/** Where the thing is, said after its name: it is the only one of that name, so this changes nothing. */
const PLACES: Readonly<Record<Language, ReadonlySet<string>>> = {
  en: setOf("on in at the there here up down top bottom left right side bar menu corner"),
  "pt-BR": setOf(
    "no na em do da ali la aqui ai a ao cima baixo topo canto lado esquerda direita barra menu lateral",
  ),
};

/**
 * A name of what sends, spends, deletes, installs, changes who can do what, or
 * says yes to a question that may be about any of these: the bot asks before
 * it, whatever was said.
 */
const MATTERS =
  /^(?:delet|remov|eras|clear|discard|send|submit|pay|buy|purchas|checkout|publish|post$|instal|uninstal|confirm|accept|agree|allow|approv|reject|authori|sign|log|shut|restart|reset|format|subscrib|unsubscrib|transfer|finish|continu|next$|ok$|okay$|yes$|share|invit|merge|deploy|empty|block$|deactivat|disabl|disconnect|revok|forward$|repl(?:y|ies)$|donat|call$|password|exclu|apag|elimin|limpar|descart|envi|mand|pag(?:ar|ue|amento)|compr|finaliz|conclu|public|postar|desinstal|aceit|concord|permit|autoriz|aprov|rejeit|recus|assin|cancel|sair|sai$|encerr|deslig|reinici|redefin|restaur|formatar|transfer|avanc|proxim|sim$|compartilh|convid|implant|esvazi|bloque|desativ|desconect|revog|encaminh|respond|reserv|contrat|doar$|pix$|ligar$|senha)/;

/** The same, of names whose words say it only together. */
const MATTERS_TOGETHER =
  /^(?:(?:place|complete) .*order|(?:order|book) now|move to (?:the )?(?:trash|bin)|don t save|nao salvar|turn off|make .*admin|(?:fazer|fechar|realizar) .*(?:pedido|compra)|(?:pedir|comprar) agora|mover para (?:a )?lixeira|tornar .*admin.*)/;

const matters = (words: ReadonlyArray<string>): boolean =>
  words.some((word) => MATTERS.test(word)) || MATTERS_TOGETHER.test(words.join(" "));

/** Whether `said` asks for a press, of whatever it is. */
export const asksPress = (said: string, language: Language): boolean => {
  const words = wordsOf(said);
  return VERBS[language].has(words.find((word) => !LEADS[language].has(word)) ?? "");
};

/** A thing on the screen, and where to press it. */
export interface Place {
  readonly name: string;
  readonly at: ScreenPoint;
  /** They began to say where it is, or something else: it is not begun, nor given up, until that is known. */
  readonly trails: boolean;
}

/**
 * What `said` asks to be pressed, by the one name of `names` it gives whole.
 * With `over` nothing more is said; until then a longer name may still come,
 * one of `names` or, until they are `whole`, one not read yet. With `amends`,
 * it takes the place of another they had asked to be pressed, and the name alone will do.
 */
export const pressIn = (
  said: string,
  {
    language,
    names,
    whole,
    over,
    amends = false,
  }: {
    readonly language: Language;
    readonly names: ScreenNames;
    readonly whole: boolean;
    readonly over: boolean;
    readonly amends?: boolean;
  },
): Place | null => {
  const words = wordsOf(said);
  let at = 0;
  while (LEADS[language].has(words[at] ?? "")) at++;
  if (VERBS[language].has(words[at] ?? "")) at++;
  else if (!amends) return null;
  const known = names.map((name) => ({ ...name, words: wordsOf(name.name) }));
  for (; at < words.length; at++) {
    const rest = words.slice(at);
    const goesOn = rest.join(" ");
    const found = known.filter(
      ({ words: its }) => its.length > 0 && its.every((word, nth) => word === rest[nth]),
    );
    const longest = Math.max(0, ...found.map(({ words: its }) => its.length));
    const [one, other] = found.filter(({ words: its }) => its.length === longest);
    if (one === undefined) {
      if (LINKS[language].has(rest[0] ?? "")) continue;
      return null;
    }
    // Two things of one name, or the start of another's.
    if (other !== undefined || one.at === null || matters(one.words)) return null;
    const after = rest.slice(longest);
    const [next, then] = after;
    const placed = after.every((word) => PLACES[language].has(word));
    // "Na" may begin anything, while they speak.
    const trails = placed && !over && LINKS[language].has(after.at(-1) ?? "");
    if (next !== undefined && !placed && !AFTER[language].has(next)) return null;
    if (next === "por" && (then === undefined ? over : then !== "favor")) return null;
    const longer = ({ words: its }: { readonly words: ReadonlyArray<string> }) => {
      const full = its.join(" ");
      return full.length > goesOn.length && full.startsWith(goesOn);
    };
    return !over && next === undefined && (!whole || known.some(longer))
      ? null
      : { name: one.name, at: one.at, trails };
  }
  return null;
};
