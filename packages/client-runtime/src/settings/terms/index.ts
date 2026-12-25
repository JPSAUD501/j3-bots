// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import type { SettingsTerms } from "../search.ts";
import { en } from "./en.ts";
import { ptBR } from "./pt-BR.ts";

/** The search's own words in each language. Not in the catalog, which a window loads first. */
export const settingsTerms: Readonly<Record<Language, SettingsTerms>> = { en, "pt-BR": ptBR };
