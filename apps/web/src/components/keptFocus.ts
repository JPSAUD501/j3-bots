// SPDX-License-Identifier: AGPL-3.0-or-later
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

/** Marks what holds a row, a tile or a section's name, first, and its menu's button. */
export const PLACE = "data-roster-place";
/** What opens over the page: a row's menu, or the question it asks. */
const OVER = "[data-base-ui-portal]";

/** One place in the roster, by what it shows, so it is found again where it moved to. */
interface Place {
  readonly element: HTMLElement;
  readonly key: string | undefined;
}

const rosterOf = (scroller: RefObject<HTMLElement | null>) =>
  scroller.current?.closest("nav") ?? null;

const placesIn = (roster: HTMLElement): ReadonlyArray<Place> =>
  [...roster.querySelectorAll<HTMLElement>(`[${PLACE}]`)].map((element) => ({
    element,
    key: element.querySelector<HTMLElement>("[data-roster-row]")?.dataset["rosterRow"],
  }));

/** `element`'s place, then the ones after it, then the ones before it, nearest first. */
const around = (roster: HTMLElement, element: HTMLElement): ReadonlyArray<Place> => {
  const places = placesIn(roster);
  const at = places.findIndex((place) => place.element === element);
  return at === -1 ? [] : [...places.slice(at), ...places.slice(0, at).toReversed()];
};

/** Whether most of `element` shows in what the roster scrolls in. */
const inView = (scroller: HTMLElement, element: HTMLElement) => {
  const view = scroller.getBoundingClientRect();
  const { top, bottom } = element.getBoundingClientRect();
  const middle = (top + bottom) / 2;
  return middle >= view.top && middle <= view.bottom;
};

/** Does `then` once nothing that takes focus lies over the page, and focus is back in it. */
export const onceUncovered = (then: () => void) => {
  requestAnimationFrame(() => {
    if ((document.activeElement?.closest(OVER) ?? null) === null) return then();
    const observer = new MutationObserver(() => {
      observer.disconnect();
      onceUncovered(then);
    });
    observer.observe(document.body, { childList: true });
  });
};

/**
 * Keeps the keyboard's place in the roster when the row it is on, or whose
 * menu or question is open, leaves its list: on that row where it moved to, or
 * else, as when that is out of view, on the one that took its place, the one
 * before it, or `otherwise`.
 */
export function useKeptFocus(
  /** What the roster's rows scroll in. */
  scroller: RefObject<HTMLElement | null>,
  otherwise: (roster: HTMLElement) => HTMLElement,
) {
  /** The place focus is on and the ones around it, as they last stood. */
  const held = useRef<ReadonlyArray<Place>>([]);
  /** The same, of a place that left, until focus is given to another. */
  const left = useRef<ReadonlyArray<Place>>([]);
  useEffect(() => {
    const onFocus = ({ target }: FocusEvent) => {
      const roster = rosterOf(scroller);
      if (roster === null || !(target instanceof Element) || target.closest(OVER) !== null) return;
      const place = target.closest<HTMLElement>(`[${PLACE}]`);
      held.current = place === null ? [] : around(roster, place);
      // The search field, or a section's name being typed, has it on purpose. A menu that closes
      // gives it to whatever had it before, a row included, which is not where it was.
      if (place === null && roster.contains(target)) left.current = [];
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [scroller]);
  // After every commit, any of which may take the row away.
  useLayoutEffect(() => {
    const roster = rosterOf(scroller);
    const [place] = held.current;
    if (roster === null || place === undefined) return;
    if (place.element.isConnected) {
      held.current = around(roster, place.element);
      return;
    }
    left.current = held.current;
    held.current = [];
    onceUncovered(() => {
      const places = left.current;
      left.current = [];
      if (places.length === 0 || !roster.isConnected) return;
      const now = placesIn(roster);
      const shown = places.flatMap(({ element, key }) => {
        const place = now.find(
          (each) => each.element === element || (key !== undefined && each.key === key),
        );
        return place === undefined ? [] : [place.element];
      });
      const view = scroller.current;
      const next =
        shown.find((element) => view !== null && inView(view, element)) ?? shown.at(0) ?? null;
      const target = next?.querySelector<HTMLElement>("a, button") ?? otherwise(roster);
      target.focus();
    });
  });
}
