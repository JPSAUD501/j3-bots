// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";

/**
 * What a screen that broke says in its place, and its one button. Apart from
 * the catalogs, and in every language at once: what broke may be that a
 * catalog did not load.
 */
export const BROKE: Readonly<
  Record<Language, { readonly sentence: string; readonly again: string }>
> = {
  en: { sentence: "Something went wrong here.", again: "Try again" },
  "pt-BR": { sentence: "Algo deu errado aqui.", again: "Tentar de novo" },
};
