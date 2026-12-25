// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsEntry } from "@j3-bots/client-runtime/settings/search";
import type { WebSettingId } from "@j3-bots/client-runtime/settings/web";
import { ChevronRightIcon, SearchIcon, XIcon } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
} from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { isMac } from "../../shell/shortcuts";
import { Icon } from "../ui/icon";
import { pageIcons } from "./pageIcons";
import { placeKey } from "./place";

type Result = SettingsEntry<WebSettingId>;

const LIST = "settings-search-results";
const optionId = (index: number) => `${LIST}-${index}`;

/** Whether `target` takes what is typed: a `/` there is written, not a wish to search. */
const takesText = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, textarea, select"));

/**
 * `/`, and Ctrl+F or ⌘F, look for a setting while Settings is open, as they
 * do in Chrome's. Only from Settings itself: what opened over it, as a
 * confirmation, keeps its keys.
 */
export function useSearchKeys(panel: RefObject<HTMLElement | null>, search: () => void) {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey) return;
    const { target } = event;
    const settings = panel.current?.parentElement ?? null;
    const here =
      target === document.body || (target instanceof Node && settings?.contains(target) === true);
    const command = isMac() ? event.metaKey : event.ctrlKey;
    const find = command && !event.shiftKey && event.key.toLowerCase() === "f";
    const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !takesText(target);
    if (!here || !(find || slash)) return;
    // The window's own search, which would look at what is under Settings, stays out.
    event.preventDefault();
    event.stopPropagation();
    search();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => press(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);
}

/** The field over the list of pages. Up and Down go through what it finds while the cursor stays in it. */
export function SearchField({
  field,
  query,
  results,
  active,
  className,
  onQuery,
  onActive,
  onPick,
  onLeave,
}: {
  readonly field: RefObject<HTMLInputElement | null>;
  readonly query: string;
  /** Null while there is nothing typed, and the pages show. */
  readonly results: ReadonlyArray<Result> | null;
  readonly active: number;
  /** How it stands over the list. */
  readonly className: string;
  readonly onQuery: (query: string) => void;
  readonly onActive: (index: number) => void;
  readonly onPick: (result: Result) => void;
  /** Down from the field with nothing typed: into the list of pages. */
  readonly onLeave: () => void;
}) {
  const { t } = useI18n();
  const count = results?.length ?? 0;
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        const down = event.key === "ArrowDown";
        if (results === null && !down) return;
        event.preventDefault();
        if (results === null) return onLeave();
        if (count > 0) onActive((active + (down ? 1 : -1) + count) % count);
        return;
      }
      case "Enter": {
        const result = results?.[active];
        if (result === undefined) return;
        event.preventDefault();
        onPick(result);
        return;
      }
      case "Escape":
        // The first clears what was typed; with nothing typed it closes Settings.
        if (query === "") return;
        event.preventDefault();
        event.stopPropagation();
        onQuery("");
    }
  };
  return (
    <div className={cn("p-2", className)}>
      <label className="flex h-9 items-center gap-2 rounded-md bg-muted px-3 text-muted-foreground transition-colors duration-(--duration-fast) ease-out focus-within:outline-2 focus-within:outline-accent hover:bg-muted-strong focus-within:hover:bg-muted pointer-coarse:h-(--layout-touch-target)">
        <Icon icon={SearchIcon} />
        <input
          ref={field}
          type="search"
          role="combobox"
          aria-expanded={count > 0}
          aria-controls={count > 0 ? LIST : undefined}
          aria-activedescendant={count > 0 ? optionId(active) : undefined}
          aria-label={t("settings.search")}
          placeholder={t("settings.search")}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => onQuery(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {query !== "" && (
          <button
            type="button"
            aria-label={t("roster.search.clear")}
            onClick={() => {
              onQuery("");
              field.current?.focus();
            }}
            className="pressable-round -me-1.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-pill hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:-me-3 pointer-coarse:size-11"
          >
            <Icon icon={XIcon} size="sm" />
          </button>
        )}
      </label>
    </div>
  );
}

/** A row a narrow screen scrolls under the field, which stays over it: brought into view, it stops short of it. */
export const underField = "min-h-11 scroll-mt-16";

/** Keeps the active result in view as the keys move it, and as Back returns to the results. */
const follow = (row: HTMLLIElement | null) => row?.scrollIntoView({ block: "nearest" });

/** What the search found, in the look of the list it stands in for, each with where it is. */
export function SearchResults({
  query,
  results,
  active,
  chevron,
  onActive,
  onPick,
}: {
  readonly query: string;
  readonly results: ReadonlyArray<Result>;
  readonly active: number;
  /** On a narrow screen, where a row leads to a page of its own. */
  readonly chevron: boolean;
  readonly onActive: (index: number) => void;
  readonly onPick: (result: Result) => void;
}) {
  const { t, plural } = useI18n();
  return (
    <>
      <p
        role="status"
        className={cn(
          results.length === 0
            ? "px-3 py-2 text-sm wrap-anywhere text-muted-foreground"
            : "sr-only",
        )}
      >
        {results.length === 0
          ? t("settings.search.none", { query: query.trim() })
          : plural("settings.search.count", results.length)}
      </p>
      {results.length > 0 && (
        <ul
          id={LIST}
          role="listbox"
          aria-label={t("settings.search.results")}
          // The cursor stays in the field, for the keys that go on through the results.
          onMouseDown={(event) => event.preventDefault()}
          className="flex flex-col gap-0.5"
        >
          {results.map((result, index) => (
            <li
              ref={index === active ? follow : undefined}
              key={`${placeKey(result.place)}:${result.setting ?? ""}`}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              onPointerMove={() => {
                if (index !== active) onActive(index);
              }}
              onClick={() => onPick(result)}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 text-sm transition-colors duration-(--duration-state)",
                chevron ? underField : "min-h-9",
                index === active && "bg-muted",
              )}
            >
              <Icon icon={pageIcons[result.place.page]} className="text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-pretty wrap-break-word">{result.title}</span>
                {result.within !== null && (
                  <span className="text-2xs text-pretty wrap-break-word text-muted-foreground">
                    {result.within}
                  </span>
                )}
              </span>
              {chevron && (
                <Icon icon={ChevronRightIcon} className="text-muted-foreground rtl:-scale-x-100" />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
