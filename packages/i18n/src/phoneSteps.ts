// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language, PhoneAction } from "@j3-bots/contracts";

/**
 * What a bot's call did on the person's phone, as its step in the work fold
 * says it (decision 0130), apart from the catalogs: few conversations hold a
 * phone step, so a client loads these once a fold opens with one, and
 * shows such a step as using the phone until they come (`tool.phone`).
 */
interface Phrases {
  readonly did: string;
  readonly doing: string;
  /** What a search that answered read, by how many: `{count}`. */
  readonly counted?: { readonly one: string; readonly other: string };
}

const WORDS: { readonly [L in Language]: { readonly [A in PhoneAction]: Phrases } } = {
  en: {
    "calendar.events": {
      did: "Read the calendar",
      doing: "Reading the calendar",
      counted: {
        one: "Read {count} event from the calendar",
        other: "Read {count} events from the calendar",
      },
    },
    "calendar.create": {
      did: "Added an event to the calendar",
      doing: "Adding an event to the calendar",
    },
    "calendar.update": {
      did: "Changed an event in the calendar",
      doing: "Changing an event in the calendar",
    },
    "calendar.delete": {
      did: "Deleted an event from the calendar",
      doing: "Deleting an event from the calendar",
    },
    "contacts.search": {
      did: "Looked up contacts",
      doing: "Looking up contacts",
      counted: { one: "Found {count} contact", other: "Found {count} contacts" },
    },
    "contacts.create": { did: "Added a contact", doing: "Adding a contact" },
    "contacts.update": { did: "Changed a contact", doing: "Changing a contact" },
    "photos.search": {
      did: "Listed the photos",
      doing: "Listing the photos",
      counted: { one: "Listed {count} photo", other: "Listed {count} photos" },
    },
    "photos.get": { did: "Looked at a photo", doing: "Looking at a photo" },
    "photos.save": {
      did: "Saved a photo to the gallery",
      doing: "Saving a photo to the gallery",
    },
    "location.current": {
      did: "Checked where the phone is",
      doing: "Checking where the phone is",
    },
    "clipboard.set": {
      did: "Copied a text to the phone",
      doing: "Copying a text to the phone",
    },
  },
  "pt-BR": {
    "calendar.events": {
      did: "Leu a agenda",
      doing: "Lendo a agenda",
      counted: { one: "Leu {count} evento da agenda", other: "Leu {count} eventos da agenda" },
    },
    "calendar.create": {
      did: "Criou um evento na agenda",
      doing: "Criando um evento na agenda",
    },
    "calendar.update": {
      did: "Mudou um evento na agenda",
      doing: "Mudando um evento na agenda",
    },
    "calendar.delete": {
      did: "Apagou um evento da agenda",
      doing: "Apagando um evento da agenda",
    },
    "contacts.search": {
      did: "Procurou contatos",
      doing: "Procurando contatos",
      counted: { one: "Achou {count} contato", other: "Achou {count} contatos" },
    },
    "contacts.create": { did: "Criou um contato", doing: "Criando um contato" },
    "contacts.update": { did: "Mudou um contato", doing: "Mudando um contato" },
    "photos.search": {
      did: "Listou as fotos",
      doing: "Listando as fotos",
      counted: { one: "Listou {count} foto", other: "Listou {count} fotos" },
    },
    "photos.get": { did: "Viu uma foto", doing: "Vendo uma foto" },
    "photos.save": {
      did: "Salvou uma foto na galeria",
      doing: "Salvando uma foto na galeria",
    },
    "location.current": {
      did: "Viu onde o celular está",
      doing: "Vendo onde o celular está",
    },
    "clipboard.set": {
      did: "Copiou um texto no celular",
      doing: "Copiando um texto no celular",
    },
  },
};

/** A phone step's words in one language. */
export interface PhoneStepWords {
  /**
   * What the step is doing while it runs, or did once it ran; a search that
   * answered, how many it read.
   */
  readonly text: (action: PhoneAction, running: boolean, count: number | undefined) => string;
}

/** The phone steps' words in `locale`. */
export function phoneStepWords(locale: Language): PhoneStepWords {
  const words = WORDS[locale];
  const numbers = new Intl.NumberFormat(locale);
  const plurals = new Intl.PluralRules(locale);
  return {
    text: (action, running, count) => {
      const { did, doing, counted } = words[action];
      if (running) return doing;
      if (counted === undefined || count === undefined) return did;
      const text = plurals.select(count) === "one" ? counted.one : counted.other;
      return text.replace("{count}", numbers.format(count));
    },
  };
}
