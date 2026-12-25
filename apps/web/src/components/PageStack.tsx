// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../lib/cn";
import type { DataAttributes } from "../lib/dataAttributes";
import "./pageStack.css";

interface Page {
  /** The pages it is under, outermost first, then its own key. */
  readonly path: ReadonlyArray<string>;
  readonly content: ReactNode;
  /** Where it came from, until it is in its place; `beside`, in place of one that is not above or under it. */
  readonly from: "start" | "end" | "beside" | null;
  /** Where it leaves to; null for the page shown. */
  readonly to: "start" | "end" | null;
}

const keyOf = ({ path }: Pick<Page, "path">) => path.at(-1) ?? "";

/** The pages drawn once the one at `path` is shown: it, and those it sends away. */
const showing = (
  pages: ReadonlyArray<Page>,
  path: ReadonlyArray<string>,
  content: ReactNode,
): ReadonlyArray<Page> => {
  const key = keyOf({ path });
  const shown = pages.find(({ to }) => to === null);
  if (shown === undefined || keyOf(shown) === key) {
    return pages.map((page) => (page === shown ? { ...page, path, content } : page));
  }
  const deeper = path.includes(keyOf(shown));
  if (!deeper && !shown.path.includes(key)) return [{ path, content, from: "beside", to: null }];
  return [
    ...pages.flatMap((page) =>
      keyOf(page) === key
        ? []
        : [
            page === shown
              ? { ...page, from: null, to: deeper ? ("start" as const) : ("end" as const) }
              : page,
          ],
    ),
    { path, content, from: deeper ? ("end" as const) : ("start" as const), to: null },
    // The deeper one is always the later one, so no page moves in the document, which would end its motion.
  ].toSorted((a, b) => a.path.length - b.path.length);
};

const Leaving = createContext(false);

/** How far pages were scrolled as they were left, by the way down to each. */
interface Left {
  readonly places: Map<string, number>;
  /** The way down to the page a stack is in, ended as each step of it is; empty for one in no other. */
  readonly under: string;
}

/** What the page around a stack remembers for it, since the stack goes with that page. */
const LeftAround = createContext<Left | null>(null);

const STEP = "\n";

/**
 * `ref`, while the page this is in is the one shown: two pages that name
 * themselves with the same ref, as a pane's title, do not take it from each
 * other while one gives way to the other.
 */
export const useShownPage = <T,>(value: T): T | undefined => (use(Leaving) ? undefined : value);

/**
 * Moves focus with the page a panel shows, as a new screen takes it: to its
 * start, or the page itself where that takes none, and on the way back to what
 * opened the page left, marked with its key as `data-place`.
 */
export function useFocusOnPage(
  key: string,
  page: RefObject<HTMLElement | null>,
  start: () => HTMLElement | null | undefined,
) {
  const last = useRef(key);
  const follow = useEffectEvent((to: string) => {
    const left = last.current;
    last.current = to;
    if (left === to) return;
    const opener = page.current?.querySelector<HTMLElement>(`[data-place="${CSS.escape(left)}"]`);
    if (opener) opener.focus();
    // Not scrolled to: the page is still on its way, and a pane's title is always in view.
    else (start() ?? page.current)?.focus({ preventScroll: true });
  });
  useEffect(() => follow(key), [key]);
}

/**
 * The pages of a panel, one shown at a time, that go a level deeper and come
 * back: `path` names the page shown, after the ones it is under. A page under
 * the one shown moves in from the end as that one makes way, and Back takes it
 * out the way it came, quicker; a page that is neither settles in place of the
 * other. The one that leaves stays as it was, out of reach, until it has gone.
 * On the way back a page is scrolled to where it was left, and so is what a
 * stack inside it showed. Under reduced motion a page takes the other's place
 * at once.
 *
 * It takes the room its column has left, and each page fills it.
 */
export function PageStack({
  path,
  pageRef,
  className,
  focusable = false,
  attributes,
  children,
}: {
  readonly path: ReadonlyArray<string>;
  /** The page shown. */
  readonly pageRef?: RefObject<HTMLDivElement | null>;
  /** Each page's own classes: how it scrolls, and its padding. */
  readonly className: string;
  /**
   * A page takes the focus itself where nothing at its start does. Tab passes
   * such a page, so one with only text to read, which Tab should reach for the
   * arrows to scroll it, is not.
   */
  readonly focusable?: boolean;
  /** What else marks each page, as what the roster's drags scroll. */
  readonly attributes?: DataAttributes;
  readonly children: ReactNode;
}) {
  const [pages, setPages] = useState<ReadonlyArray<Page>>(() => [
    { path, content: children, from: null, to: null },
  ]);
  const shown = pages.find(({ to }) => to === null);
  // Stored during render, as React allows for state derived from a previous render.
  if (shown?.content !== children || shown?.path.join("\n") !== path.join("\n")) {
    setPages(showing(pages, path, children));
  }
  const frame = useRef<HTMLDivElement>(null);
  const around = use(LeftAround);
  const [places] = useState(() => around?.places ?? new Map<string, number>());
  const under = around?.under ?? "";
  const wayTo = (page: Page) => `${under}${keyOf(page)}${STEP}`;
  const comeBack = useEffectEvent((page: Page | undefined, element: Element | undefined) => {
    if (page === undefined || element === undefined) return;
    const at = places.get(wayTo(page));
    if (at === undefined) return;
    element.scrollTop = at;
    places.delete(wayTo(page));
  });
  const leave = useEffectEvent((page: Page | undefined, element: Element | undefined) => {
    if (page !== undefined && element !== undefined) places.set(wayTo(page), element.scrollTop);
  });
  /** What was under a page that is no longer on the way to the one shown opens anew. */
  const forget = useEffectEvent((path: ReadonlyArray<string>) => {
    for (const way of places.keys()) {
      if (way === under || !way.startsWith(under)) continue;
      const [step = ""] = way.slice(under.length).split(STEP);
      if (!path.includes(step)) places.delete(way);
    }
  });
  // The whole stack comes and goes with the page it is in, as the details under a little one.
  const enter = useEffectEvent(() => comeBack(pages[0], frame.current?.children[0]));
  const exit = useEffectEvent(() => {
    const at = pages.findIndex(({ to }) => to === null);
    leave(pages[at], frame.current?.children[at]);
  });
  useLayoutEffect(() => {
    enter();
    return () => exit();
  }, []);
  useLayoutEffect(() => {
    const [only] = pages;
    if (only !== undefined && pages.length === 1 && only.from === null) {
      forget(only.path);
      return;
    }
    const drawn = [...(frame.current?.children ?? [])];
    pages.forEach((page, index) => {
      if (page.to === "start") leave(page, drawn[index]);
      if (page.from === "start") comeBack(page, drawn[index]);
    });
    let current = true;
    const settle = () => {
      if (!current) return;
      setPages((now) => now.flatMap((page) => (page.to === null ? [{ ...page, from: null }] : [])));
    };
    const moving = drawn.flatMap((element) => element.getAnimations());
    if (moving.length === 0) settle();
    else void Promise.allSettled(moving.map(({ finished }) => finished)).then(settle);
    return () => {
      current = false;
    };
  }, [pages]);
  return (
    <div ref={frame} className="page-stack relative min-h-0 min-w-0 flex-1">
      {pages.map((page) => {
        const leaving = page.to !== null;
        return (
          <div
            {...attributes}
            key={keyOf(page)}
            ref={leaving ? undefined : pageRef}
            data-page={keyOf(page)}
            data-from={page.from ?? undefined}
            data-to={page.to ?? undefined}
            inert={leaving}
            tabIndex={focusable ? -1 : undefined}
            className={cn(
              "stacked-page absolute inset-0 outline-none",
              page.from === "beside" && "conversation-open",
              className,
            )}
          >
            <Leaving value={leaving}>
              <LeftAround value={{ places, under: wayTo(page) }}>{page.content}</LeftAround>
            </Leaving>
          </div>
        );
      })}
    </div>
  );
}
