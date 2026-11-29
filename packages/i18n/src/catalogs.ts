// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import { en } from "./en.ts";
import { type Catalog, type I18n, i18nOf } from "./i18n.ts";
import { ptBR } from "./pt-BR.ts";

/** Every language's catalog, whole. */
export const CATALOGS: Readonly<Record<Language, Catalog>> = { en, "pt-BR": ptBR };

/**
 * The interface's sentences in `locale`, at once: every catalog is loaded
 * with this module. For the server and the apps, which have their code on
 * the machine; the web client loads each window's part of one catalog
 * (apps/web/i18n).
 */
export const createI18n = (locale: Language): I18n => i18nOf(locale, CATALOGS[locale]);
