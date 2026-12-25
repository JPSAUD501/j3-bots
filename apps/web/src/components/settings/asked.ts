// SPDX-License-Identifier: AGPL-3.0-or-later
import { use, useState } from "react";
import { useI18n } from "../../app/context";
import { NotSaved } from "./notSaved";

/**
 * A setting kept by what answers `change` with what now holds, or null when
 * nothing answered: it shows what was asked at once, takes one change at a
 * time, and goes back, saying so, unless the answer is what was asked.
 */
export function useAsked<Value extends string | boolean>(
  held: Value,
  change: (value: Value) => Promise<Value | null>,
) {
  const { t } = useI18n();
  const notSaved = use(NotSaved);
  const [asked, setAsked] = useState<Value | null>(null);
  const [failed, setFailed] = useState(false);
  const ask = (value: Value) => {
    if (asked !== null) return;
    setAsked(value);
    setFailed(false);
    void change(value).then((now) => {
      setAsked(null);
      setFailed(now !== value);
      if (now !== value) notSaved();
    });
  };
  return {
    value: asked ?? held,
    waiting: asked !== null,
    problem: failed ? t("settings.saveFailed") : null,
    ask,
  };
}

/** The same of one that is on or off, as its switch takes it. */
export function useAskedSwitch(held: boolean, change: (on: boolean) => Promise<boolean | null>) {
  const { value, waiting, problem, ask } = useAsked(held, change);
  return { checked: value, readOnly: waiting, problem, onChange: ask };
}
