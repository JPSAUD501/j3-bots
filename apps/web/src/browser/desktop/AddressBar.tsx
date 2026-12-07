// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import {
  type BrowserAddressBar,
  type BrowserSuggestion,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  engineHome,
  keywordIn,
  type SearchEngine,
  type SearchEngineId,
  searchUrl,
} from "@j3-bots/desktop-bridge";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { EyeOffIcon, GlobeIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { asDotCom, completionKept, completionOf } from "./completion";
import { popup } from "./controls";
import { hostOf, notSecure } from "./loading";
import { SiteTile } from "./SiteTile";
import { Icon } from "../../components/ui/icon";
import { Kbd } from "../../components/ui/kbd";

// The address of the tab in front, and the suggestions as the person types
// one. Away from it, the bar shows the address quieter than typed: no
// scheme, the host with its port, the path in a softer color. While a page
// the person or a bot asked for is on its way, its address shows at once.
// Whatever else the bar holds sits inside it, at its end: the bar keeps its
// width whatever appears there.
//
// As in Chrome, an engine's shortcut typed there offers to search with it:
// Tab, or a space right after the shortcut, does, with the engine named at
// the field's start; Backspace at the field's start goes back to the text.

/** The address, as the bar shows it while no one types: no scheme, the path quieter. */
function ShownAddress({ url }: { readonly url: string }) {
  const host = hostOf(url);
  if (host === "") return <span className="truncate">{url}</span>;
  const parsed = new URL(url);
  const name = parsed.hostname.startsWith("www.") ? parsed.hostname.slice(4) : parsed.hostname;
  const rest = `${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}`;
  return (
    <span className="flex min-w-0 overflow-hidden">
      {/* Short of room, the path goes first, then the port, then the name's start: its end names the site. */}
      <span dir="rtl" className="max-w-full shrink-0 truncate text-foreground">
        <bdi dir="ltr">{name}</bdi>
      </span>
      <span className="min-w-0 truncate text-muted-foreground">
        {parsed.port !== "" && <span className="text-foreground">:{parsed.port}</span>}
        {rest}
      </span>
    </span>
  );
}

/** How safe the way to the page is, where the site's icon would be: a plain mark, or "Not secure". */
function Security({
  tab,
  led,
}: {
  readonly tab: DesktopBrowserTab | null;
  /** Something leads the field, as a site's info: it stands for the globe. */
  readonly led: boolean;
}) {
  const { t } = useI18n();
  const insecure = tab === null ? null : notSecure(tab);
  if (insecure !== null) {
    return (
      <span
        className={cn(
          "relative flex shrink-0 items-center gap-1 text-xs font-medium",
          insecure === "plain" ? "text-muted-foreground" : "text-destructive",
        )}
        title={t("desktopBrowser.loading.notSecureHint")}
      >
        <Icon icon={TriangleAlertIcon} size="sm" />
        {/* In a narrow bar the mark alone says it, as Chromium's does, so the address keeps its room. */}
        <span className="@max-[20rem]:sr-only">{t("desktopBrowser.loading.notSecure")}</span>
      </span>
    );
  }
  if (tab?.private === true) {
    return <Icon icon={EyeOffIcon} className="relative text-muted-foreground" />;
  }
  return led ? null : <Icon icon={GlobeIcon} className="relative text-muted-foreground" />;
}

export function AddressBar({
  bridge,
  tab,
  addressBar,
  command,
  addressRef,
  mac,
  onCover,
  leading,
  zoom,
  presence,
  trailing,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  /** The engines it searches with; `null` until the browser has said. */
  readonly addressBar: BrowserAddressBar | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly addressRef: RefObject<HTMLInputElement | null>;
  /** On a Mac, where ⌘Return opens the address in a new tab, as Alt+Enter does elsewhere. */
  readonly mac: boolean;
  /** The suggestions lie over the page, or no longer do. */
  readonly onCover: (what: string, covers: boolean) => void;
  /** At the start of the bar, in place of the globe: the site's own control. */
  readonly leading?: ReactNode;
  /** The page's zoom, at the end of the bar, when it is not 100%. */
  readonly zoom?: ReactNode;
  /** Who is on the tab, at the end of the bar: the first to give way in a narrow one. */
  readonly presence?: ReactNode;
  /** At the end of the bar, after the private tab's mark. */
  readonly trailing?: ReactNode;
}) {
  const { t } = useI18n();
  // What was typed, on the tab it was typed on: another tab in front, and it goes.
  const ref = tab?.ref ?? null;
  const [typed, setTyped] = useState<{
    readonly on: BrowserTabRef | null;
    readonly text: string;
  } | null>(null);
  const typing = typed !== null && typed.on === ref ? typed.text : null;
  const setTyping = (text: string | null) => setTyped(text === null ? null : { on: ref, text });
  const engines = addressBar?.engines ?? [];
  // The engine the person searches with by its shortcut, on the tab they chose it on.
  const [keyword, setKeyword] = useState<{
    readonly on: BrowserTabRef | null;
    readonly engine: SearchEngineId;
  } | null>(null);
  const searching =
    keyword !== null && keyword.on === ref && typing !== null
      ? (engines.find((engine) => engine.id === keyword.engine) ?? null)
      : null;
  // Where the caret goes once the field shows the text given back as a search by shortcut ends.
  const caret = useRef<number | null>(null);
  // The suggestions, with the text they are for: Enter takes one only for the text typed now.
  const [suggested, setSuggested] = useState<{
    readonly text: string;
    readonly list: ReadonlyArray<BrowserSuggestion>;
  } | null>(null);
  const suggestions = suggested?.list ?? [];
  const [chosen, setChosen] = useState(0);
  // The completion shown after what is typed, selected, for the text it follows, and the row it
  // stands for: on the first row only, as Chromium's field shows the row chosen.
  const [inline, setInline] = useState<{
    readonly text: string;
    readonly rest: string;
    readonly first: BrowserSuggestion;
  } | null>(null);
  const listId = useId();
  const asked = useRef(0);
  const listed = typing !== null && typing.trim() !== "" && suggestions.length > 0;
  const current = listed && suggested?.text === typing;
  const rest = inline !== null && inline.text === typing && chosen === 0 ? inline.rest : "";
  // The completion shown is selected, so typing replaces it and deleting takes it away first.
  useLayoutEffect(() => {
    if (typing !== null && rest !== "") {
      addressRef.current?.setSelectionRange(typing.length, typing.length + rest.length, "backward");
    }
  }, [typing, rest, addressRef]);
  useEffect(() => {
    onCover("suggestions", listed);
  }, [listed, onCover]);
  // A new tab waits for an address; the app's own pages have their own fields, and one already
  // on its way to a page waits for it.
  const blankTab =
    tab !== null && tab.url === "" && tab.internal === null && tab.pending === null ? ref : null;
  useEffect(() => {
    if (blankTab !== null) addressRef.current?.focus();
  }, [blankTab, addressRef]);

  /**
   * `text` is typed now, and `complete` says whether a page visited may complete it: not after
   * a deletion, which leaves what the person meant, nor with the caret short of its end, as in
   * Chromium. `kept`: what is left of the completion shown, while the one for `text` is on its way.
   */
  const type = (
    text: string,
    complete: boolean,
    kept: string,
    engine: SearchEngine | null = searching,
  ) => {
    setTyping(text);
    setInline(kept === "" || inline === null ? null : { text, rest: kept, first: inline.first });
    const mine = ++asked.current;
    void bridge.suggest({ text, complete, on: ref, keyword: engine?.id ?? null }).then((found) => {
      if (mine !== asked.current) return;
      setSuggested({ text, list: found });
      setChosen(0);
      // Not once the person moved the caret off the end while the list was on its way.
      const field = addressRef.current;
      const atEnd =
        field !== null &&
        field.selectionStart === text.length &&
        field.selectionEnd === field.value.length;
      const first = found[0];
      setInline(
        complete && atEnd && first !== undefined
          ? { text, rest: completionOf(text, first), first }
          : null,
      );
    });
  };
  /** Searches with `engine` by its shortcut, for `words`, the field holding only them. */
  const searchWith = (engine: SearchEngine, words: string) => {
    setKeyword({ on: ref, engine: engine.id });
    type(words, false, "", engine);
  };
  /** Ends searching with an engine by its shortcut: the field holds the shortcut and the words again. */
  const leaveKeyword = (engine: SearchEngine, words: string) => {
    setKeyword(null);
    caret.current = engine.keyword.length;
    type(words === "" ? engine.keyword : `${engine.keyword} ${words}`, false, "", null);
  };
  useLayoutEffect(() => {
    if (caret.current === null) return;
    addressRef.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  // The engine whose shortcut starts what is typed, which Tab searches with.
  const tabTo = searching === null && typing !== null ? keywordIn(engines, typing) : null;
  const done = () => {
    // Suggestions still on their way are for text no longer typed.
    asked.current += 1;
    setTyping(null);
    setKeyword(null);
    setSuggested(null);
    setInline(null);
    addressRef.current?.blur();
  };
  /** Goes to `suggestion`, or to `text`, here or in a new tab beside this one (`inNewTab`). */
  const take = (suggestion: BrowserSuggestion | undefined, text: string, inNewTab: boolean) => {
    if (suggestion?._tag === "tab") command({ _tag: "show", tab: suggestion.tab });
    else {
      const words = text.trim();
      // Before its list arrives, a search by shortcut goes to that engine, or with no words to its site.
      const input =
        suggestion !== undefined
          ? suggestion.url
          : searching === null
            ? text
            : words === ""
              ? (engineHome(searching.url) ?? "")
              : searchUrl(searching.url, words);
      if (input.trim() === "" || tab === null) return;
      command(
        inNewTab
          ? { _tag: "open", input, private: tab.private, beside: tab.ref }
          : { _tag: "go", tab: tab.ref, input },
      );
    }
    done();
  };

  const focused = typing !== null;
  // The page on its way, or the one there.
  const address = tab === null ? "" : (tab.pending ?? tab.url);
  return (
    <div className="relative min-w-0 flex-1 px-1">
      <div
        data-slot="address-field"
        className={cn(
          "@container relative flex h-8 items-center gap-1.5 overflow-hidden rounded-full bg-muted px-3 text-sm",
          focused && "bg-surface outline-2 outline-accent",
        )}
      >
        {leading !== undefined && <span className="relative flex shrink-0">{leading}</span>}
        <Security tab={tab} led={leading !== undefined} />
        {/* The address takes the room it needs before what sits at the field's end, and keeps some
            of it however narrow: who is on the tab gives way first. */}
        <span className="relative flex min-w-12 flex-auto items-center gap-1.5 self-stretch">
          {searching !== null && (
            <span className="shrink-0 rounded-sm bg-muted-strong px-1.5 py-0.5 text-xs font-medium">
              {t("desktopBrowser.suggest.searchEngine", { engine: searching.name })}
            </span>
          )}
          <input
            ref={addressRef}
            role="combobox"
            aria-expanded={listed}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-label={
              searching === null
                ? t("desktopBrowser.address")
                : t("desktopBrowser.suggest.searchEngine", { engine: searching.name })
            }
            placeholder={searching === null ? t("desktopBrowser.address") : ""}
            spellCheck={false}
            // The window has a tab in front while it is open: none only as its first one comes,
            // and what was typed then would be lost as it comes in front.
            disabled={tab === null}
            // Away from it, the address is still its value, drawn by the shown address over it.
            value={typing === null ? address : typing + rest}
            onFocus={(event) => {
              setTyping(address);
              // Clicking the address takes all of it.
              event.currentTarget.select();
            }}
            onBlur={() => {
              asked.current += 1;
              setTyping(null);
              setKeyword(null);
              setSuggested(null);
              setInline(null);
            }}
            onChange={(event) => {
              const field = event.currentTarget;
              const deleted =
                event.nativeEvent instanceof InputEvent &&
                event.nativeEvent.inputType.startsWith("delete");
              const atEnd =
                field.selectionStart === field.value.length &&
                field.selectionEnd === field.value.length;
              // A space typed right after an engine's shortcut searches with it, as in Chrome.
              const named = searching === null ? keywordIn(engines, field.value) : null;
              if (!deleted && atEnd && named !== null && named.query === "") {
                searchWith(named.engine, "");
                return;
              }
              type(
                field.value,
                !deleted && atEnd,
                deleted || typing === null ? "" : completionKept(typing, rest, field.value),
              );
            }}
            onSelect={(event) => {
              // Moving the caret, or selecting other than the completion, takes what the field
              // shows as typed, as Chromium does: Enter goes to it, and the caret stays put.
              const field = event.currentTarget;
              if (
                typing === null ||
                rest === "" ||
                (field.selectionStart === typing.length &&
                  field.selectionEnd === field.value.length)
              ) {
                return;
              }
              const atEnd =
                field.selectionStart === field.value.length &&
                field.selectionEnd === field.value.length;
              type(field.value, atEnd, "");
            }}
            onKeyDown={(event) => {
              const field = event.currentTarget;
              if (
                event.key === "Tab" &&
                !event.shiftKey &&
                tabTo !== null &&
                (!current || chosen === 0)
              ) {
                event.preventDefault();
                searchWith(tabTo.engine, tabTo.query?.trim() ?? "");
                return;
              }
              if (
                event.key === "Backspace" &&
                searching !== null &&
                field.selectionStart === 0 &&
                field.selectionEnd === 0
              ) {
                event.preventDefault();
                leaveKeyword(searching, field.value);
                return;
              }
              // As Chrome's, Tab and Shift+Tab move through the rows, and out of the field past them.
              if (event.key === "Tab" && current && !event.altKey && !event.ctrlKey) {
                const next = chosen + (event.shiftKey ? -1 : 1);
                if (next >= 0 && next < suggestions.length) {
                  event.preventDefault();
                  setChosen(next);
                }
                return;
              }
              // The rows move only in the list for what is typed now, which Enter takes from.
              if (event.key === "ArrowDown" && current) {
                event.preventDefault();
                setChosen((at) => Math.min(at + 1, suggestions.length - 1));
              } else if (event.key === "ArrowUp" && current) {
                event.preventDefault();
                setChosen((at) => Math.max(at - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                const inNewTab = mac ? event.metaKey : event.altKey;
                // Ctrl+Enter: the word typed, without the completion shown, as a .com site, whatever
                // is suggested. Otherwise the row chosen, the first unless the person moved, in the
                // list for what is typed now; before that list arrives, the page the completion
                // shown stands for, or what is typed.
                if (event.ctrlKey && searching === null) {
                  take(undefined, asDotCom(typing ?? event.currentTarget.value), inNewTab);
                } else {
                  take(
                    current ? suggestions[chosen] : rest !== "" ? inline?.first : undefined,
                    event.currentTarget.value,
                    inNewTab,
                  );
                }
              } else if (event.key === "Escape") {
                event.preventDefault();
                done();
              }
            }}
            className={cn(
              "relative min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground",
              !focused && address !== "" && "text-transparent",
            )}
          />
          {!focused && address !== "" && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 start-0.5 end-0 flex items-center"
            >
              <ShownAddress url={address} />
            </span>
          )}
        </span>
        {zoom !== undefined && <span className="relative flex shrink-0">{zoom}</span>}
        {presence !== undefined && (
          <span className="relative flex max-w-[45%] min-w-0 shrink-[100] items-center">
            {presence}
          </span>
        )}
        {tab?.private === true && (
          <span
            className="relative shrink-0 rounded-full border border-border px-1.5 text-2xs text-muted-foreground"
            title={t("desktopBrowser.privateHint")}
          >
            {t("desktopBrowser.private")}
          </span>
        )}
        {trailing !== undefined && <span className="relative flex shrink-0">{trailing}</span>}
      </div>
      {listed && (
        <ul
          id={listId}
          role="listbox"
          className={cn(popup, "absolute inset-x-1 top-full z-40 mt-1.5 flex flex-col")}
          // A click on the list keeps the address focused until it is taken.
          onMouseDown={(event) => event.preventDefault()}
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion._tag === "search" ? "search" : `${suggestion._tag}:${suggestion.url}`}
              role="option"
              aria-selected={index === chosen}
              onClick={() => take(suggestion, typing, false)}
              // Resting on a row only marks it, as in Chromium: the row chosen, and the field, stay.
              className="flex h-10 cursor-default items-center gap-2.5 rounded-md px-2.5 hover:bg-muted/60 aria-selected:bg-muted"
            >
              <Suggestion suggestion={suggestion} engines={engines} />
              {index === 0 && tabTo !== null && (
                <span
                  className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation();
                    searchWith(tabTo.engine, tabTo.query?.trim() ?? "");
                  }}
                >
                  <Kbd>{t("desktopBrowser.suggest.tabKey")}</Kbd>
                  {t("desktopBrowser.suggest.searchEngine", { engine: tabTo.engine.name })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One row of the suggestions: the site, its title, and where it comes from. */
function Suggestion({
  suggestion,
  engines,
}: {
  readonly suggestion: BrowserSuggestion;
  readonly engines: ReadonlyArray<SearchEngine>;
}) {
  const { t } = useI18n();
  if (suggestion._tag === "search") {
    const engine = engines.find((each) => each.id === suggestion.engine);
    return (
      <>
        <Icon icon={SearchIcon} className="text-muted-foreground" />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="truncate">{suggestion.text}</span>
          {engine !== undefined && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("desktopBrowser.suggest.engineSearch", { engine: engine.name })}
            </span>
          )}
        </span>
      </>
    );
  }
  if (suggestion._tag === "go") {
    return (
      <>
        <Icon icon={GlobeIcon} className="text-muted-foreground" />
        <span className="truncate">{suggestion.url}</span>
      </>
    );
  }
  const note =
    suggestion._tag === "tab"
      ? t("desktopBrowser.suggest.goToTab")
      : suggestion.by._tag === "bot"
        ? suggestion.by.bot === null
          ? t("desktopBrowser.suggest.byBot")
          : t("desktopBrowser.suggest.byBotNamed", { name: suggestion.by.bot.name })
        : null;
  return (
    <>
      <SiteTile url={suggestion.url} title={suggestion.title} icon={suggestion.icon} />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate">{suggestion.title || siteOf(suggestion.url)}</span>
        <span className="truncate text-xs text-muted-foreground">
          {note === null ? suggestion.url : `${note} · ${siteOf(suggestion.url)}`}
        </span>
      </span>
    </>
  );
}
