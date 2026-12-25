// SPDX-License-Identifier: AGPL-3.0-or-later
import { type FocusEvent, type RefObject, useLayoutEffect, useRef } from "react";

const CONTROLS = "a[href], button:not(:disabled), input:not(:disabled)";

const rowsOf = (list: HTMLElement) => [
  ...list.querySelectorAll<HTMLElement>(":scope > div > ul > [data-reorder-key]"),
];

/** The first control after `list` on its page. */
const following = (list: HTMLElement) =>
  [...(list.closest("[data-page]") ?? document).querySelectorAll<HTMLElement>(CONTROLS)].find(
    (control) =>
      !list.contains(control) &&
      (list.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );

/**
 * Keeps the keyboard's place in the rows of a `RowList` when the row it is on,
 * or whose question is open, goes: on the row that takes its place, the one
 * before it, or what follows the list. Focus moved elsewhere meanwhile stays.
 */
export function useFocusAfterRow(
  root: RefObject<HTMLDivElement | null>,
  keys: ReadonlyArray<string>,
) {
  /** The row last on, and where it stood. */
  const row = useRef<{ readonly key: string; readonly at: number } | null>(null);
  const within = useRef(false);
  useLayoutEffect(() => {
    const list = root.current;
    const on = row.current;
    if (list === null || on === null || !within.current) return;
    const now = keys.indexOf(on.key);
    if (now !== -1) {
      row.current = { key: on.key, at: now };
      return;
    }
    row.current = null;
    within.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const rows = rowsOf(list);
    const near = [...rows.slice(on.at), ...rows.slice(0, on.at).toReversed()];
    const next = near.flatMap((each) => each.querySelector<HTMLElement>(CONTROLS) ?? []);
    (next[0] ?? following(list))?.focus();
  });
  return {
    // A row's question is drawn elsewhere on the page, but React tells of its focus here too.
    onFocus: ({ target }: FocusEvent) => {
      within.current = true;
      const list = root.current;
      const at = list === null ? -1 : rowsOf(list).findIndex((each) => each.contains(target));
      const key = keys[at];
      if (key !== undefined) row.current = { key, at };
    },
    onBlur: ({ currentTarget, relatedTarget }: FocusEvent) => {
      // A row taken away blurs with nowhere to go, which is not leaving.
      if (relatedTarget !== null && !currentTarget.contains(relatedTarget)) within.current = false;
    },
  };
}
