// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import type { PhoneStepWords } from "@j3-bots/i18n";
import { useEffect, useMemo, useState } from "react";

interface Loaded {
  readonly wordsIn: (locale: Language) => PhoneStepWords;
}

/** The words once loaded, and the load under way: one for every step that asks. */
let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

/**
 * The phone steps' words in `locale` (`stepText`), loaded apart
 * (`@j3-bots/i18n/phone-steps`) the first time a step that says them shows, as a
 * work fold opens on one: `wanted`. Undefined until they come, or when they
 * could not, which the next such step tries again.
 */
export function usePhoneStepWords(locale: Language, wanted: boolean): PhoneStepWords | undefined {
  const [words, setWords] = useState(() => loaded);
  useEffect(() => {
    if (!wanted || words !== null) return;
    let shown = true;
    loading ??= import("@j3-bots/i18n/phone-steps").then(({ phoneStepWords }) => {
      loaded = { wordsIn: phoneStepWords };
      return loaded;
    });
    loading.then(
      (made) => {
        if (shown) setWords(made);
      },
      () => {
        loading = null;
      },
    );
    return () => {
      shown = false;
    };
  }, [wanted, words]);
  return useMemo(() => words?.wordsIn(locale), [words, locale]);
}
