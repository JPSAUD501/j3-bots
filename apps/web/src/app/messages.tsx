// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import { i18nOf, type I18n, type Messages, resolveLocale } from "@j3-bots/i18n";
import { useLocation } from "@tanstack/react-router";
import { use, useDeferredValue, useEffect, type ReactNode } from "react";
import { usePreferences } from "../preferences/preferences";
import { I18nValue } from "./context";
import { type WebWindow, windowOf } from "./windows";

/**
 * Each window's sentences in each language, a chunk of its own: the part of
 * that language's catalog the window's code can show (i18n/plugin.ts).
 */
const loaders: Readonly<
  Record<WebWindow, Readonly<Record<Language, () => Promise<{ readonly default: Messages }>>>>
> = {
  app: {
    en: () => import("virtual:j3-bots/messages/app/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/app/pt-BR"),
  },
  quick: {
    en: () => import("virtual:j3-bots/messages/quick/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/quick/pt-BR"),
  },
  record: {
    en: () => import("virtual:j3-bots/messages/record/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/record/pt-BR"),
  },
  browser: {
    en: () => import("virtual:j3-bots/messages/browser/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/browser/pt-BR"),
  },
  "app-window": {
    en: () => import("virtual:j3-bots/messages/app-window/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/app-window/pt-BR"),
  },
  "mini-app": {
    en: () => import("virtual:j3-bots/messages/mini-app/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/mini-app/pt-BR"),
  },
  setup: {
    en: () => import("virtual:j3-bots/messages/setup/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/setup/pt-BR"),
  },
  "screen-bar": {
    en: () => import("virtual:j3-bots/messages/screen-bar/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/screen-bar/pt-BR"),
  },
  "screen-marks": {
    en: () => import("virtual:j3-bots/messages/screen-marks/en"),
    "pt-BR": () => import("virtual:j3-bots/messages/screen-marks/pt-BR"),
  },
};

/** Each window's sentences in a language, fetched the first time they are read. */
const loaded = new Map<string, Promise<I18n>>();
const i18nFor = (webWindow: WebWindow, locale: Language): Promise<I18n> => {
  const part = `${webWindow}/${locale}`;
  const known = loaded.get(part);
  if (known !== undefined) return known;
  const loading = loaders[webWindow][locale]().then((module) => i18nOf(locale, module.default));
  loaded.set(part, loading);
  // One that failed is fetched again the next time it is read.
  loading.catch(() => loaded.delete(part));
  return loading;
};

/**
 * Interface text in the operator's language: their choice, or the browser's.
 * The page fetches only its window's sentences, in the language it shows,
 * and shows nothing before they have loaded; when the operator picks another
 * language, it stays in the one it shows until the new one has.
 */
export function I18nProvider({ locale, children }: { locale?: Language; children: ReactNode }) {
  const { language } = usePreferences();
  const webWindow = windowOf(useLocation({ select: (location) => location.pathname }));
  const resolved =
    locale ?? (language === "system" ? resolveLocale(navigator.languages) : language);
  const i18n = use(i18nFor(webWindow, useDeferredValue(resolved)));
  useEffect(() => {
    document.documentElement.lang = i18n.locale;
  }, [i18n.locale]);
  return <I18nValue i18n={i18n}>{children}</I18nValue>;
}
