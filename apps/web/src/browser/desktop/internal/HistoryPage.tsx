// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserVisit, DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import { dateTimeFormat, siteOf } from "@j3-bots/client-runtime/presentation";
import { EllipsisIcon, HistoryIcon, SearchIcon, SearchXIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty";
import { lineField } from "../../../components/ui/field";
import { MenuItem, MenuPopup } from "../../../components/ui/menu";
import { cn } from "../../../lib/cn";
import type { DesktopBrowserBridge } from "../../../live/desktop";
import type { OpenBookmark } from "../bookmarks/BookmarksBar";
import { SiteTile } from "../SiteTile";
import { ClearDataDialog } from "./ClearDataDialog";
import { Icon } from "../../../components/ui/icon";

// The history, a page of the app's own in a tab: where the shared tabs
// went, the latest first, by day; found by the words of a title or an
// address, forgotten one at a time or by site, and cleared with the rest of
// what the browser kept.

/** How long typing rests before the search runs. */
const TYPING_MS = 150;

export function HistoryPage({
  bridge,
  command,
  onOpen,
  onSignIns,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onOpen: OpenBookmark;
  readonly onSignIns?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [visits, setVisits] = useState<ReadonlyArray<BrowserVisit> | null>(null);
  const [more, setMore] = useState(false);
  const [clearing, setClearing] = useState(false);
  // The fresh reads asked for: an answer to an older one, or a page read on
  // from an older list, is not shown.
  const asked = useRef(0);
  const readingOn = useRef(false);

  // The first visits found, once typing rests, and again whenever the history changes.
  useEffect(() => {
    const read = () => {
      const mine = ++asked.current;
      void bridge.history({ text: query.trim() }).then((page) => {
        if (mine !== asked.current) return;
        setVisits(page?.visits ?? []);
        setMore(page?.more ?? false);
      });
    };
    const timer = window.setTimeout(read, TYPING_MS);
    let seen: number | null = null;
    void bridge.state().then((now) => {
      seen ??= now?.history ?? null;
    });
    const stop = bridge.onChange((state) => {
      if (seen !== null && state.history !== seen) read();
      seen = state.history;
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [bridge, query]);

  /** The next visits, from the moment of the last one shown: one there already is not shown twice. */
  const readOn = () => {
    const last = visits?.at(-1);
    if (last === undefined || readingOn.current) return;
    readingOn.current = true;
    const list = asked.current;
    void bridge.history({ text: query.trim(), before: last.at + 1 }).then((page) => {
      readingOn.current = false;
      if (list !== asked.current || page === null) return;
      setVisits((shown) => {
        const had = new Set((shown ?? []).map(visitKey));
        return [...(shown ?? []), ...page.visits.filter((visit) => !had.has(visitKey(visit)))];
      });
      setMore(page.more);
    });
  };

  const days = byDay(visits ?? []);
  const dayName = useDayName();
  const time = dateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const searching = query.trim() !== "";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border px-4 py-3">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 ps-3">
          <h1 className="display-type text-xl">{t("desktopBrowser.library.history")}</h1>
          <label className="relative ms-auto w-full max-w-xs">
            <span className="sr-only">{t("desktopBrowser.library.history.search")}</span>
            <Icon
              icon={SearchIcon}
              className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              className={cn(lineField, "ps-9")}
              placeholder={t("desktopBrowser.library.history.search")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <Button size="sm" onClick={() => setClearing(true)}>
            {t("desktopBrowser.library.clear")}
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {visits !== null && visits.length === 0 ? (
          searching ? (
            <EmptyState
              icon={SearchXIcon}
              title={t("desktopBrowser.library.history.noMatch", { text: query.trim() })}
            />
          ) : (
            <EmptyState
              icon={HistoryIcon}
              title={t("desktopBrowser.library.history.empty.title")}
              body={t("desktopBrowser.library.history.empty")}
            />
          )
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            {days.map((day) => (
              <section key={day.key} aria-label={dayName(day.at)}>
                <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">
                  {dayName(day.at)}
                </h2>
                <ul className="flex flex-col">
                  {day.visits.map((visit) => (
                    <li
                      key={visitKey(visit)}
                      className="flex items-center gap-1 rounded-md hover:bg-muted"
                    >
                      <button
                        type="button"
                        onClick={(event) => onOpen(visit.url, event.ctrlKey || event.metaKey)}
                        onAuxClick={(event) => {
                          if (event.button === 1) onOpen(visit.url, true);
                        }}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-1.5 text-start text-sm outline-none focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <span className="w-16 shrink-0 text-xs tabular-nums text-muted-foreground">
                          {time.format(visit.at)}
                        </span>
                        <SiteTile url={visit.url} title={visit.title} />
                        <span className="flex min-w-0 flex-1 flex-col leading-tight">
                          <span className="truncate">{visit.title || siteOf(visit.url)}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {visit.by._tag === "bot"
                              ? `${visit.by.bot?.name ?? t("desktopBrowser.library.history.byBot")} · ${siteOf(visit.url)}`
                              : siteOf(visit.url)}
                          </span>
                        </span>
                      </button>
                      <MenuPrimitive.Root>
                        <MenuPrimitive.Trigger
                          className="pressable-round me-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground"
                          aria-label={t("desktopBrowser.library.actions", {
                            name: visit.title || siteOf(visit.url),
                          })}
                        >
                          <Icon icon={EllipsisIcon} />
                        </MenuPrimitive.Trigger>
                        <MenuPopup side="bottom" align="end">
                          <MenuItem onClick={() => onOpen(visit.url, true)}>
                            {t("desktopBrowser.library.openNewTab")}
                          </MenuItem>
                          <MenuItem
                            onClick={() => command({ _tag: "forgetVisit", url: visit.url })}
                          >
                            {t("desktopBrowser.library.history.forget")}
                          </MenuItem>
                          <MenuItem onClick={() => command({ _tag: "forgetSite", url: visit.url })}>
                            {t("desktopBrowser.library.history.forgetSite", {
                              site: siteOf(visit.url),
                            })}
                          </MenuItem>
                        </MenuPopup>
                      </MenuPrimitive.Root>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {more && (
              <Button variant="ghost" size="sm" className="self-center" onClick={readOn}>
                {t("desktopBrowser.library.history.more")}
              </Button>
            )}
          </div>
        )}
      </div>
      <ClearDataDialog
        open={clearing}
        onClose={() => setClearing(false)}
        command={command}
        onSignIns={onSignIns}
      />
    </div>
  );
}

/** A visit as the page tells it from another. */
const visitKey = (visit: BrowserVisit) =>
  `${visit.url} ${visit.at} ${visit.by._tag === "bot" ? (visit.by.bot?.id ?? "bot") : "person"}`;

interface Day {
  /** The day's own key, as the system's calendar has it. */
  readonly key: string;
  /** A moment in the day. */
  readonly at: number;
  readonly visits: ReadonlyArray<BrowserVisit>;
}

/** `visits`, the latest first, in the days of the system's calendar. */
const byDay = (visits: ReadonlyArray<BrowserVisit>): ReadonlyArray<Day> => {
  const days: Array<{ key: string; at: number; visits: Array<BrowserVisit> }> = [];
  for (const visit of visits) {
    const date = new Date(visit.at);
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const last = days.at(-1);
    if (last?.key === key) last.visits.push(visit);
    else days.push({ key, at: visit.at, visits: [visit] });
  }
  return days;
};

/** A day as the history heads it: today, yesterday, or its date. */
function useDayName() {
  const { t, locale } = useI18n();
  const date = dateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (at: number) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const today = start.getTime();
    start.setDate(start.getDate() - 1);
    if (at >= today) return t("desktopBrowser.library.history.today");
    if (at >= start.getTime()) return t("desktopBrowser.library.history.yesterday");
    return date.format(at);
  };
}
