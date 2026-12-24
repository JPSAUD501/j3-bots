// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserControl, BrowserViewState } from "@j3-bots/client-runtime";
import {
  botsTab,
  closeFailed,
  type Frozen,
  frozenOf,
  lineWorks,
  listedTabs,
  outOfReach,
  pointersInPicture,
  tabComputerName,
  type ViewerTab,
  viewLiveness,
} from "@j3-bots/client-runtime/presentation";
import { useOpenParked, usePageUse, useRefusedInput } from "@j3-bots/client-runtime/react";
import { liveLine, pausedWords, tabOpenFailed } from "@j3-bots/client-runtime/wording";
import type { Bot, BrowserInput, BrowserTabRef } from "@j3-bots/contracts";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  LoaderCircleIcon,
  PlusIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { useI18n } from "../app/context";
import { DocsLink } from "../components/DocsLink";
import { Button } from "../components/ui/button";
import { textField } from "../components/ui/field";
import { Kbd } from "../components/ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { cn } from "../lib/cn";
import { BrowserSurface } from "./BrowserSurface";
import { useBrowser, useBrowserTabs, usePairedDevices, useViewerTabs } from "./context";
import { LEAVE_PAGE_KEY } from "./input";
import { usePassingNotice } from "./notice";
import { useOnline } from "./online";
import { TabHold } from "./TabHold";
import {
  addressOf,
  BROWSER_SETUP_DOCS,
  frontTab,
  siteOf,
} from "@j3-bots/client-runtime/presentation";
import { type TabView, useTabView } from "./useTabView";
import { paneBar, paneTitle } from "../components/ui/paneBar";
import { Icon } from "../components/ui/icon";

/** What the shell asks of an open viewer. */
export interface BrowserViewerHandle {
  /** Closes the viewer, or with `next` does that instead; what this device held goes back first. */
  readonly requestClose: (next?: () => void) => void;
}

interface BrowserViewerProps {
  readonly bot: Bot;
  /** The tab asked for, or the bot's front tab. */
  readonly target: BrowserTabRef | "front";
  /** The tab shown changed, as the bot's front tab moved: the address keeps it. */
  readonly onShown: (tab: BrowserTabRef) => void;
  readonly onClose: () => void;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly headingId: string;
  readonly ref?: Ref<BrowserViewerHandle>;
}

/**
 * The bot's tab, live: its site, its address with Wait for me at its end,
 * and the page. Touching the page is using it, with no step before: what
 * the person does over the picture reaches the page, the bots on the tab
 * wait, and they carry on by themselves once the person stops, after a
 * short countdown Now skips. Wait for me holds them until Continue.
 * Leaving gives the tab back at once. It follows the bot to a pop-up the
 * page opens, as a sign-in window, and back when it closes. From a server
 * that shares its tabs it shows any tab, the bot's first, and the tabs menu
 * moves between them, opens a new one and closes the one shown; with no tab
 * open, it offers a new one.
 */
export function BrowserViewer({
  bot,
  target,
  onShown,
  onClose,
  headingRef,
  headingId,
  ref,
}: BrowserViewerProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const { source } = useBrowser();
  // The bot's own tabs say which is its front tab, which the viewer follows.
  const own = useBrowserTabs(bot.id);
  const { tabs, shared } = useViewerTabs(bot.id);
  const listed = tabs === null ? null : listedTabs(tabs, NONE_CLOSING);
  const [problem, say] = usePassingNotice();

  // The tab shown: the one asked for, until the bot's front tab changes, as when the page opens a
  // pop-up; then the front tab. A tab that closes gives way to the front tab, and on a server that
  // shares its tabs, to the bot's tab or the first.
  const [asked, setAsked] = useState<BrowserTabRef | null>(target === "front" ? null : target);
  // `asked` is a tab the person just opened, which the list may not hold yet: it is waited for.
  const [fresh, setFresh] = useState(false);
  const ask = (tab: BrowserTabRef | null, opened = false) => {
    setAsked(tab);
    setFresh(opened);
  };
  // A tab asked for while the viewer is open, as from a help card, is shown at once.
  const [seenTarget, setSeenTarget] = useState(target);
  if (seenTarget !== target) {
    setSeenTarget(target);
    ask(target === "front" ? null : target);
  }
  const frontRef = own === null ? null : (frontTab(own)?.ref ?? null);
  const [seenFront, setSeenFront] = useState<BrowserTabRef | null | undefined>(undefined);
  if (own !== null && seenFront !== frontRef) {
    setSeenFront(frontRef);
    if (seenFront !== undefined && frontRef !== null) ask(frontRef);
  }
  const holdsAsked = listed?.some((each) => each.ref === asked) ?? false;
  if (fresh && holdsAsked) setFresh(false);
  const waiting = fresh && !holdsAsked;
  const tab: ViewerTab | null =
    listed === null || waiting
      ? null
      : ((asked === null ? undefined : listed.find((each) => each.ref === asked)) ??
        listed.find((each) => each.ref === frontRef) ??
        (shared ? (botsTab(listed, bot.id) ?? listed[0]) : undefined) ??
        null);
  // The address follows the tab shown, so a reload shows it again.
  const shownRef = tab?.ref ?? null;
  const keepShown = useEffectEvent((shown: BrowserTabRef) => {
    if (shown !== target) onShown(shown);
  });
  useEffect(() => {
    if (shownRef !== null) keepShown(shownRef);
  }, [shownRef]);

  // New tabs asked for and not opened yet: the first can wait minutes for the server to fetch its browser.
  const [opening, setOpening] = useState(0);
  const openTab = () => {
    setOpening((now) => now + 1);
    void source.openBrowserTab(null).then((result) => {
      setOpening((now) => now - 1);
      if (result._tag === "done") ask(result.value, true);
      else say(tabOpenFailed(result.failure, i18n));
    });
  };
  const closeTab = (closed: ViewerTab) => {
    void source.closeBrowserTab(closed.ref).then((result) => {
      if (closeFailed(result)) say(t("browser.grid.closeFailed"));
    });
  };

  const pane = useRef<TabPaneHandle>(null);
  const requestClose = useEffectEvent((next: () => void = onClose) => {
    pane.current?.leave();
    next();
  });
  useImperativeHandle(ref, () => ({ requestClose: (next) => requestClose(next) }), []);
  const closeButton = useRef<HTMLButtonElement>(null);
  const site = tab === null ? "" : siteOf(tab.url);

  return (
    <section aria-labelledby={headingId} className="flex h-full min-h-0 flex-col">
      <header className={cn(paneBar, "gap-2")}>
        <h2
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className={cn(paneTitle, "min-w-0 flex-1")}
        >
          {site || t("browser.viewer.title")}
        </h2>
        {shared && listed !== null && (
          <TabsMenu
            tabs={listed}
            shown={shownRef}
            onShow={(each) => ask(each)}
            onNew={openTab}
            onCloseTab={closeTab}
          />
        )}
        <Button
          ref={closeButton}
          variant="ghost-muted"
          size="icon"
          onClick={() => requestClose()}
          aria-label={t("browser.close")}
        >
          <Icon icon={XIcon} />
        </Button>
      </header>
      {problem !== null && (
        <p
          role="alert"
          className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-blocked"
        >
          {problem}
        </p>
      )}
      {tab === null ? (
        <div className="relative flex min-h-0 flex-1">
          {opening > 0 ? (
            <StageNote busy>{t("browser.preparing")}</StageNote>
          ) : (
            listed !== null &&
            !waiting && (
              <StageNote
                {...(shared
                  ? { action: { label: t("browser.live.newTab"), onPress: openTab } }
                  : {})}
              >
                {t(shared ? "browser.noTabs" : "browser.noTab")}
              </StageNote>
            )
          )}
        </div>
      ) : (
        <TabPane
          // Each tab is used on its own: leaving one gives it back.
          key={tab.ref}
          ref={pane}
          tab={tab}
          site={site}
          onLeavePage={() => closeButton.current?.focus()}
        />
      )}
    </section>
  );
}

/** No tab is closing: the wide viewer closes a tab at once, with no Undo to wait for. */
const NONE_CLOSING: ReadonlySet<BrowserTabRef> = new Set();

/**
 * The tabs of a server that shares them, behind their count: each to show,
 * the one shown checked, then a new tab and closing the one shown.
 */
function TabsMenu({
  tabs,
  shown,
  onShow,
  onNew,
  onCloseTab,
}: {
  readonly tabs: ReadonlyArray<ViewerTab>;
  readonly shown: BrowserTabRef | null;
  readonly onShow: (tab: BrowserTabRef) => void;
  readonly onNew: () => void;
  readonly onCloseTab: (tab: ViewerTab) => void;
}) {
  const { t, plural } = useI18n();
  const current = tabs.find((each) => each.ref === shown) ?? null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon"
            aria-label={plural("browser.live.tabs", tabs.length)}
          />
        }
      >
        <span className="flex size-5 items-center justify-center rounded-sm border-2 border-current text-2xs font-semibold">
          {tabs.length}
        </span>
      </MenuTrigger>
      <MenuPopup side="bottom" align="end">
        {tabs.map((each) => (
          <MenuItem key={each.ref} checked={each.ref === shown} onClick={() => onShow(each.ref)}>
            <span className="truncate">
              {each.title === "" ? siteOf(each.url) || t("browser.panel.newTab") : each.title}
            </span>
          </MenuItem>
        ))}
        {tabs.length > 0 && <MenuSeparator />}
        <MenuItem icon={<Icon icon={PlusIcon} />} onClick={onNew}>
          {t("browser.live.newTab")}
        </MenuItem>
        {current !== null && (
          <MenuItem icon={<Icon icon={XIcon} />} destructive onClick={() => onCloseTab(current)}>
            {t("browser.live.closeTab")}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** What the viewer asks of the tab it shows. */
interface TabPaneHandle {
  /** Gives back what this device holds on the tab, at once. */
  readonly leave: () => void;
}

/** One tab's address and page, and the person's use of it. */
function TabPane({
  tab,
  site,
  onLeavePage,
  ref,
}: {
  readonly tab: ViewerTab;
  readonly site: string;
  readonly onLeavePage: () => void;
  readonly ref: Ref<TabPaneHandle>;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  // Declared first, so it runs before the view closes as the pane goes: what was held goes back.
  const leaving = useRef(() => {});
  useEffect(() => () => leaving.current(), []);

  const { source } = useBrowser();
  const shared = useSyncExternalStore(source.sharedBrowser.subscribe, source.sharedBrowser.get);
  const shown = tab;
  const { stageRef, box, current: tabView } = useTabView(tab.ref);
  const state: BrowserViewState | null = tabView?.state ?? null;
  const use = usePageUse({ tab: shown, send: tabView?.view.send ?? null, shared });
  const status = state?.status._tag;
  const frozen = frozenOf({
    where: shown.where,
    online: useOnline(),
    status: viewLiveness(state),
  });
  const openParked = useOpenParked({
    tab: shown.ref,
    where: shown.where,
    view: tabView?.view ?? null,
    state,
  });
  const refused = useRefusedInput(tabView?.view.refused ?? null);
  const computer = tabComputerName(shown, usePairedDevices());
  const live = frozen._tag === "live";
  const usable = status === "live" && live && !outOfReach(shown.holder);
  // Why the page takes nothing now, or that input was not sent, in place of the tab's line.
  const frozenText =
    live && refused === null ? null : liveLine({ frozen, line: "", refused, computer }, i18n);
  const reconnecting = status === "reconnecting" || status === "paused";

  const leave = () => {
    tabView?.releasing();
    use.leave();
  };
  useEffect(() => {
    leaving.current = leave;
  });
  useImperativeHandle(ref, () => ({ leave: () => leaving.current() }), []);

  return (
    <>
      {tabView !== null && (
        <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
          <Navigation url={tab.url} send={use.send} frozen={!live} />
          {frozenText !== null || reconnecting ? (
            <p
              role="status"
              className="max-w-[40%] min-w-0 truncate px-1 text-xs text-muted-foreground"
            >
              {frozenText ?? t("browser.reconnecting")}
            </p>
          ) : null}
          {(live ? frozenText === null && !reconnecting : lineWorks(use.line, frozen)) && (
            <TabHold line={use.line} onWait={use.waitForMe} onGiveBack={use.giveBack} />
          )}
          {use.holding && (
            <Kbd className="hidden shrink-0 pointer-fine:inline-flex">
              {t("browser.viewer.leaveKey", { key: LEAVE_PAGE_KEY })}
            </Kbd>
          )}
        </div>
      )}
      <div ref={stageRef} className="relative flex min-h-0 flex-1 items-center justify-center p-3">
        {tabView !== null && box !== null && (
          <>
            <BrowserSurface
              view={tabView.view}
              tab={shown.ref}
              address={shown.url}
              viewport={state?.viewport ?? null}
              box={{ width: Math.max(box.width - 24, 64), height: Math.max(box.height - 24, 64) }}
              usable={usable}
              send={use.send}
              holding={use.holding}
              onIt={shown.onIt}
              pointers={live && !pointersInPicture(shown.where)}
              label={t("browser.page", { site: site || t("browser.panel.newTab") })}
              description={t("browser.viewer.touchIsUsing")}
              onLeave={onLeavePage}
            />
            <StageState tabView={tabView} frozen={frozen} computer={computer} onOpen={openParked} />
            {use.holding && live && state?.control?.dialog != null && (
              <PageDialog
                key={`${state.control.generation}:${state.control.dialog.kind}:${state.control.dialog.message}`}
                site={site}
                dialog={state.control.dialog}
                onAnswer={(accept, promptText) =>
                  use.send({
                    type: "dialog",
                    accept,
                    ...(promptText === undefined ? {} : { promptText }),
                  })
                }
              />
            )}
          </>
        )}
      </div>
    </>
  );
}

/** What stands over the picture when there is none to show, or it is out of date. */
function StageState({
  tabView,
  frozen,
  computer,
  onOpen,
}: {
  readonly tabView: TabView;
  readonly frozen: Frozen;
  /** The computer a paused page was open on, when its name is known. */
  readonly computer: string | null;
  /** Opens the paused page again. */
  readonly onOpen: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { status } = tabView.state;
  switch (status._tag) {
    case "connecting":
    case "live":
    case "reconnecting":
    case "paused": {
      // The toolbar says that it is opening.
      if (frozen._tag === "opening") {
        return (
          <Icon
            icon={LoaderCircleIcon}
            size="xl"
            className="absolute text-muted-foreground motion-safe:animate-spin"
          />
        );
      }
      if (frozen._tag !== "parked") return null;
      const { title, body, action } = pausedWords(frozen, computer, i18n);
      return (
        <StageNote
          title={title}
          {...(action === null ? {} : { action: { label: action, onPress: onOpen } })}
        >
          {body}
        </StageNote>
      );
    }
    case "gone":
      return <StageNote>{t("browser.gone")}</StageNote>;
    case "setup-needed":
      return (
        <StageNote link={{ label: t("details.browser.howToFix"), href: BROWSER_SETUP_DOCS }}>
          {t("browser.setupNeeded")}
        </StageNote>
      );
    case "replaced":
      return (
        <StageNote action={{ label: t("browser.showHere"), onPress: tabView.reopen }}>
          {t("browser.replaced")}
        </StageNote>
      );
    case "failed":
      return (
        <StageNote action={{ label: t("browser.retry"), onPress: tabView.reopen }}>
          {t("browser.failed")}
        </StageNote>
      );
  }
}

function StageNote({
  title,
  children,
  busy = false,
  action,
  link,
}: {
  /** What happened, over what it means. */
  readonly title?: string;
  readonly children: ReactNode;
  /** It says what is under way: a spinner shows above it, and it is read out as it shows. */
  readonly busy?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void };
  /** A page that says more, opened outside the app. */
  readonly link?: { readonly label: string; readonly href: string };
}) {
  return (
    <div
      role={busy ? "status" : undefined}
      className="absolute inset-3 flex flex-col items-center justify-center gap-3 rounded-md bg-background/90 p-6 text-center"
    >
      {busy && (
        <Icon
          icon={LoaderCircleIcon}
          size="xl"
          className="text-muted-foreground motion-safe:animate-spin"
        />
      )}
      {title !== undefined && <p className="-mb-2 text-base font-medium">{title}</p>}
      <p className="max-w-80 text-sm text-muted-foreground">{children}</p>
      {action !== undefined && <Button onClick={action.onPress}>{action.label}</Button>}
      {link !== undefined && <DocsLink href={link.href}>{link.label}</DocsLink>}
    </div>
  );
}

/** Back, forward, reload and the address: going somewhere is using the page. */
function Navigation({
  url,
  send,
  frozen,
}: {
  readonly url: string;
  readonly send: (input: BrowserInput) => void;
  /** The page takes nothing now: back, forward and reload wait for it. */
  readonly frozen: boolean;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<{ readonly from: string; readonly text: string } | null>(null);
  const [bad, setBad] = useState(false);
  // A new tab waits for an address, with the cursor in the field, as a browser's does.
  const field = useRef<HTMLInputElement>(null);
  const [blank] = useState(url === "");
  useEffect(() => {
    if (blank) field.current?.focus();
  }, [blank]);
  // What the operator typed stays until the page goes elsewhere.
  const text = draft !== null && draft.from === url ? draft.text : url;
  const go = () => {
    const address = addressOf(text);
    setBad(address === null);
    if (address === null) return;
    setDraft(null);
    send({ type: "navigate", url: address });
  };
  return (
    <>
      <Button
        variant="ghost-muted"
        size="icon-sm"
        disabled={frozen}
        onClick={() => send({ type: "back" })}
        aria-label={t("browser.viewer.back")}
      >
        <Icon icon={ArrowLeftIcon} />
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-sm"
        disabled={frozen}
        onClick={() => send({ type: "forward" })}
        aria-label={t("browser.viewer.forward")}
      >
        <Icon icon={ArrowRightIcon} />
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-sm"
        disabled={frozen}
        onClick={() => send({ type: "reload" })}
        aria-label={t("browser.viewer.reload")}
      >
        <Icon icon={RotateCwIcon} />
      </Button>
      <form
        // The address is checked here, so a host alone can be taken as https.
        noValidate
        className="flex min-w-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          go();
        }}
      >
        <input
          ref={field}
          type="url"
          inputMode="url"
          enterKeyHint="go"
          value={text}
          onChange={(event) => {
            setBad(false);
            setDraft({ from: url, text: event.target.value });
          }}
          onFocus={(event) => event.currentTarget.select()}
          aria-label={t("browser.viewer.address")}
          aria-invalid={bad}
          aria-describedby={bad ? "browser-address-error" : undefined}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className={cn(textField, "h-8 px-2.5 font-mono text-2xs pointer-coarse:h-11")}
        />
        {bad && (
          <span
            id="browser-address-error"
            role="alert"
            className="px-2.5 pt-1 text-2xs text-blocked"
          >
            {t("browser.viewer.badAddress")}
          </span>
        )}
      </form>
    </>
  );
}

/** A dialog the page waits on, for the person using the page to answer: the wide viewer's and the live view's. */
export function PageDialog({
  site,
  dialog,
  onAnswer,
}: {
  readonly site: string;
  readonly dialog: NonNullable<BrowserControl["dialog"]>;
  readonly onAnswer: (accept: boolean, promptText?: string) => void;
}) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState(dialog.defaultValue);
  const title =
    dialog.kind === "beforeunload"
      ? t("browser.dialog.leave")
      : t("browser.dialog.from", { site: site || t("browser.panel.newTab") });
  return (
    <div
      role="alertdialog"
      aria-label={title}
      className="absolute inset-x-6 top-6 mx-auto flex max-w-sm flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-overlay"
    >
      <p className="text-xs font-semibold">{title}</p>
      {dialog.message !== "" && (
        <p className="text-sm whitespace-pre-wrap wrap-break-word">{dialog.message}</p>
      )}
      {dialog.kind === "prompt" && (
        <input
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          aria-label={title}
          className={cn(textField, "h-9")}
        />
      )}
      <div className="flex justify-end gap-2">
        {dialog.kind !== "alert" && (
          <Button variant="outline" size="sm" onClick={() => onAnswer(false)}>
            {t("browser.dialog.dismiss")}
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          onClick={() => onAnswer(true, dialog.kind === "prompt" ? answer : undefined)}
        >
          {t("browser.dialog.accept")}
        </Button>
      </div>
    </div>
  );
}
