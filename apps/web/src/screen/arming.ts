// SPDX-License-Identifier: AGPL-3.0-or-later
import { type KeyboardEvent, useEffect, useState } from "react";

/**
 * How long a button of the bar shows before it takes a press, in ms: it comes
 * up where another was, and a press meant for that must not say yes, open the
 * field, stop what was just sent, nor close the bar.
 */
const ARMS_AFTER = 350;

/** What the first press at the bar's end does: Stop is after Send. */
type Last = "send" | "stop" | "close";

/**
 * Whether Stop and Close take a press: not at once where Close takes the place
 * of another, nor where Stop comes to that of Send. Stop in the place of a
 * Close that did is there at once.
 */
export const useArmed = (last: Last): boolean => {
  const [shown, setShown] = useState({ last, armed: true });
  if (shown.last !== last) {
    const armed = last === "send" || (last === "stop" && shown.last === "close" && shown.armed);
    setShown({ last, armed });
  }
  useEffect(() => {
    if (shown.armed) return;
    const timer = window.setTimeout(() => setShown({ ...shown, armed: true }), ARMS_AFTER);
    return () => window.clearTimeout(timer);
  }, [shown]);
  return shown.armed;
};

/** Whether what is known by `key` has shown for long enough to be what a press was meant for. */
export const useSeen = (key: string, shown = true): boolean => {
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setSeen(key), ARMS_AFTER);
    return () => window.clearTimeout(timer);
  }, [key, shown]);
  return seen === key;
};

/**
 * What answers a question: nothing, for the moment it takes to be seen. It
 * waits as long as it takes, and takes no keys by itself: only a press on a
 * button of its answers, or Escape once the person moved the keys there.
 */
export const useAnswer = (onAnswer: (yes: boolean) => void, shown = true) => {
  const seen = useSeen("question", shown);
  const answer = (yes: boolean) => {
    if (seen) onAnswer(yes);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    answer(false);
  };
  return { answer, onKeyDown };
};
