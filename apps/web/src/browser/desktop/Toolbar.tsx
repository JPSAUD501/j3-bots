// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BookmarkLibrary, BrowserTabRef } from "@j3-bots/contracts";
import type {
  BrowserAddressBar,
  BrowserScreenshotTaken,
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopClosed,
  DesktopDownload,
  DesktopWebApp,
} from "@j3-bots/desktop-bridge";
import {
  AppWindowIcon,
  BookOpenIcon,
  CheckIcon,
  HouseIcon,
  PanelRightIcon,
  MonitorDownIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useCallback, useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { writeClipboard } from "../../lib/clipboard";
import { deferred } from "../../lib/deferred";
import type { DesktopBrowserBridge } from "../../live/desktop";
import type { DesktopExtensionsBridge } from "../../live/desktopExtensions";
import { AddressBar } from "./AddressBar";
import { type BookmarkRows, BrowserMenu, type ReadingListRows } from "./BrowserMenu";
import { control } from "./controls";
import { DownloadsButton } from "./DownloadsButton";
import { HistoryButton } from "./HistoryButton";
import { ExtensionButtons } from "./extensions/ExtensionButtons";
import { MediaButton } from "./MediaButton";
import { barKeyDown } from "./panes";
import { PrivateWindows } from "./PrivateWindows";
import { SiteInfo } from "./permissions/SiteInfo";
import { Icon } from "../../components/ui/icon";

// The browser's top bar, left to right as the design has it: back, forward,
// reload, home if the person asked for it, the address (with the site's info
// at its start, and what the site asks while it waits, and at its end the
// zoom's magnifier when it is not 100%, Wait for me while a bot is on the tab,
// reader mode on an article and the star, and installing the site as an app,
// or opening it in the app installed), the extensions' buttons and their menu,
// the tabs' audio and video, the downloads, a private window's mark, and the menu.
// Under it, the line of a page loading. The QR code hangs under the bar, and
// a screenshot copied or saved, or the page's link copied, says so for a
// moment before the menu.

/** Create QR code's panel, fetched the first time it opens: few pages are ever made a QR code. */
const QrPanel = deferred(
  () => import("./QrPanel").then((module) => module.QrPanel),
  (props) => props.open,
).Component;

/** Installing a site as an app, fetched the first time it opens. */
const InstallAppDialog = deferred(
  () => import("./apps/InstallAppDialog").then((module) => module.InstallAppDialog),
  (props) => props.installing !== null,
).Component;

/** A round button at the end of the address. */
const inAddress =
  "ink inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground";

/** How long the bar says a screenshot or a link was copied or saved. */
const TAKEN_SHOWN_MS = 2_500;

/** What the bar says was just done, for a moment. */
interface Said {
  readonly what: "screenshotCopied" | "screenshotSaved" | "linkCopied";
}

const SAID = {
  screenshotCopied: "desktopBrowser.screenshot.copied",
  screenshotSaved: "desktopBrowser.screenshot.saved",
  linkCopied: "desktopBrowser.share.linkCopied",
} as const;

interface ToolbarProps {
  readonly bridge: DesktopBrowserBridge;
  /** The browser's extensions, whose buttons sit beside the address. */
  readonly extensions: DesktopExtensionsBridge;
  readonly tab: DesktopBrowserTab | null;
  /** A new tab the window asked for, on its way in front: the address bar is its until it comes. */
  readonly coming: BrowserTabRef | null;
  /** The engines the address bar searches with; `null` until the browser has said. */
  readonly addressBar: BrowserAddressBar | null;
  /** The person's bookmarks, which the address bar suggests; `null` while they load, or from a server with none. */
  readonly bookmarks: BookmarkLibrary | null;
  /** Every tab of the window, for the controls of their audio and video. */
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  /** The recent downloads, which the bubble lists. */
  readonly downloads: ReadonlyArray<DesktopDownload>;
  /** The sites installed as apps, which a page of one names. */
  readonly apps: ReadonlyArray<DesktopWebApp>;
  /** A download began or ended since the person last had the bubble open. */
  readonly downloadsUnseen: boolean;
  /** What was closed that can be opened again, the last closed first. */
  readonly closed: ReadonlyArray<DesktopClosed>;
  /** The person asked for the Home button in Settings → Browser. */
  readonly homeButton: boolean;
  readonly mac: boolean;
  readonly addressRef: RefObject<HTMLInputElement | null>;
  /** At the end of the address, as the key that fills a login. */
  readonly address?: ReactNode;
  /** The zoom's magnifier, at the end of the address. */
  readonly zoom?: ReactNode;
  /** Has the bots on the tab wait for the person, or go on, at the end of the address. */
  readonly hold?: ReactNode;
  /** Protected video this computer cannot play, and opening the page in another browser, at the end of the address. */
  readonly otherBrowser?: ReactNode;
  /** What the site asks while it waits, its icon after the site's info at the address's start. */
  readonly chip?: ReactNode;
  /** Something of the bar lies over the page, or no longer does. */
  readonly onCover: (what: string, covers: boolean) => void;
  readonly downloadsOpen: boolean;
  /** The bubble opened by itself, as a download began. */
  readonly downloadsAlone: boolean;
  /** The downloads bubble opens or closes, over the page. */
  readonly onDownloads: (open: boolean) => void;
  /** Opens the downloads page. */
  readonly onDownloadsPage: () => void;
  /** Takes a screenshot of the page in front, for its editor. */
  readonly onScreenshot: () => void;
  /** Opens the print preview of the tab in front. */
  readonly onPrint: () => void;
  /** The star, at the end of the address: only for a server that keeps bookmarks. */
  readonly star?: ReactNode;
  /** The menu's bookmark rows; `null` for a server that keeps no bookmarks. */
  readonly library: BookmarkRows | null;
  /** The menu's reading list rows; `null` for a server that keeps no reading list. */
  readonly readingList: ReadingListRows | null;
  /** The side panel's button: whether it is open, and opening or closing it; `null` with no panel to show. */
  readonly sidePanel: { readonly open: boolean; readonly onToggle: () => void } | null;
  readonly onHistory: () => void;
  /** Opens the task manager. */
  readonly onTaskManager: () => void;
  readonly onFind: () => void;
  readonly onSignIns?: (() => void) | undefined;
  /** Escape in the bar: the page takes the keys again. */
  readonly onLeave: () => void;
  /** In a private window, how many private windows are open: their mark and their menu. */
  readonly privateWindows?: number | undefined;
  /** Asks the person for the window's name. */
  readonly onNameWindow: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}

export function Toolbar(props: ToolbarProps) {
  const { t } = useI18n();
  const { tab, command, mac } = props;
  const on = (asked: (ref: BrowserTabRef) => DesktopBrowserCommand) => () => {
    if (tab !== null) command(asked(tab.ref));
  };
  // A site's page, not a new tab or one of the app's: its permissions, zoom and data.
  const site = tab !== null && tab.internal === null && tab.url !== "" ? tab.site : null;
  // The site info is open for the tab it was opened on, while that tab shows a site:
  // a shortcut that changes the tab closes it, and it does not open again by itself.
  const [siteInfoOf, setSiteInfoOf] = useState<BrowserTabRef | null>(null);
  const siteInfo = tab !== null && site !== null && siteInfoOf === tab.ref;
  if (siteInfoOf !== null && !siteInfo) setSiteInfoOf(null);
  const { onCover } = props;
  const onBackList = useCallback((open: boolean) => onCover("backList", open), [onCover]);
  const onForwardList = useCallback((open: boolean) => onCover("forwardList", open), [onCover]);
  useEffect(() => {
    onCover("siteInfo", siteInfo);
    return () => onCover("siteInfo", false);
  }, [onCover, siteInfo]);
  // The bar, which the QR code's panel hangs under.
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  // What was just copied or saved, said for a moment: each anew.
  const [said, setSaid] = useState<Said | null>(null);
  useEffect(
    () =>
      props.bridge.onScreenshot((taken: BrowserScreenshotTaken) =>
        setSaid({ what: taken.to === "clipboard" ? "screenshotCopied" : "screenshotSaved" }),
      ),
    [props.bridge],
  );
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), TAKEN_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [said]);
  // The QR code, under the bar, for the tab it was opened on while that tab shows a page,
  // as the site info is.
  const [qrOf, setQrOf] = useState<BrowserTabRef | null>(null);
  const qr = tab !== null && tab.url !== "" && qrOf === tab.ref;
  if (qrOf !== null && !qr) setQrOf(null);
  useEffect(() => {
    onCover("qrCode", qr);
    return () => onCover("qrCode", false);
  }, [onCover, qr]);
  // Installing the site of the tab as an app, asked for that tab while its page can be installed.
  const [installOf, setInstallOf] = useState<BrowserTabRef | null>(null);
  const webApp = tab?.webApp ?? null;
  const installable = webApp?._tag === "installable" ? webApp : null;
  const installing =
    tab !== null && installable !== null && installOf === tab.ref
      ? { tab, name: installable.name }
      : null;
  if (installOf !== null && installing === null) setInstallOf(null);
  const asking = installing !== null;
  useEffect(() => {
    onCover("install", asking);
    return () => onCover("install", false);
  }, [onCover, asking]);
  // The app installed for the page, which it can open in.
  const installedApp =
    webApp?._tag === "installed"
      ? (props.apps.find((each) => each.id === webApp.app) ?? null)
      : null;
  const appRow =
    tab === null
      ? null
      : installable !== null
        ? { label: t("desktopBrowser.apps.install.menu"), onClick: () => setInstallOf(tab.ref) }
        : installedApp !== null
          ? {
              label: t("desktopBrowser.apps.openIn", { name: installedApp.name }),
              onClick: () => command({ _tag: "openInApp", tab: tab.ref }),
            }
          : null;
  // As Chrome's: installing the page as an app, or opening it in the app, at the address's end.
  const appButton =
    tab === null || appRow === null ? null : (
      <button
        type="button"
        className={inAddress}
        aria-label={appRow.label}
        onClick={appRow.onClick}
      >
        <Icon icon={installable !== null ? MonitorDownIcon : AppWindowIcon} />
      </button>
    );
  const copyLink = () => {
    if (tab === null || tab.url === "") return;
    void writeClipboard(tab.url).then((copied) => {
      if (copied) setSaid({ what: "linkCopied" });
    });
  };
  // Reader mode, on a page that reads as an article: never while a bot drives the page.
  const reading = tab?.reader === "on";
  const reader =
    tab !== null && tab.reader !== "unavailable" && !tab.botOn ? (
      <button
        type="button"
        className={cn(inAddress, reading && "bg-muted-strong text-foreground")}
        aria-label={t("desktopBrowser.reader")}
        aria-pressed={reading}
        onClick={() => command({ _tag: "reader", tab: tab.ref, on: !reading })}
      >
        <Icon icon={BookOpenIcon} />
      </button>
    ) : null;

  return (
    <div
      ref={setBar}
      role="toolbar"
      aria-label={t("desktopBrowser.toolbar")}
      data-browser-pane="toolbar"
      onKeyDown={(event) => barKeyDown(event, props.onLeave)}
      className="relative flex h-11 shrink-0 items-center gap-0.5 border-b border-border px-1.5"
    >
      <HistoryButton
        way="back"
        bridge={props.bridge}
        tab={tab}
        command={command}
        onHistory={props.onHistory}
        onOpen={onBackList}
      />
      <HistoryButton
        way="forward"
        bridge={props.bridge}
        tab={tab}
        command={command}
        onHistory={props.onHistory}
        onOpen={onForwardList}
      />
      {tab?.loading === true ? (
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.stop")}
          onClick={on((ref) => ({ _tag: "stop", tab: ref }))}
        >
          <Icon icon={XIcon} />
        </button>
      ) : (
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.reload")}
          disabled={tab === null || tab.url === ""}
          onClick={on((ref) => ({ _tag: "reload", tab: ref }))}
        >
          <Icon icon={RotateCwIcon} />
        </button>
      )}
      {props.homeButton ? (
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.home")}
          disabled={tab === null}
          onClick={on((ref) => ({ _tag: "home", tab: ref }))}
        >
          <Icon icon={HouseIcon} />
        </button>
      ) : null}
      <AddressBar
        bridge={props.bridge}
        tab={tab}
        coming={props.coming}
        addressBar={props.addressBar}
        bookmarks={props.bookmarks}
        command={command}
        addressRef={props.addressRef}
        mac={mac}
        onCover={props.onCover}
        zoom={props.zoom}
        trailing={
          props.hold === undefined &&
          props.otherBrowser === undefined &&
          reader === null &&
          appButton === null &&
          props.address === undefined &&
          props.star === undefined ? undefined : (
            <>
              {props.hold}
              {props.otherBrowser}
              {reader}
              {appButton}
              {props.address}
              {props.star}
            </>
          )
        }
        leading={
          (tab !== null && site !== null) || props.chip !== undefined ? (
            <>
              {tab !== null && site !== null && (
                <SiteInfo
                  key={tab.ref}
                  tab={tab}
                  site={site}
                  command={command}
                  open={siteInfo}
                  onOpen={(open) => setSiteInfoOf(open ? tab.ref : null)}
                />
              )}
              {props.chip}
            </>
          ) : undefined
        }
      />
      <ExtensionButtons
        extensions={props.extensions}
        tab={tab}
        command={command}
        onOpen={(open) => props.onCover("extensions", open)}
      />
      <MediaButton tabs={props.tabs} command={command} onCover={props.onCover} />
      <DownloadsButton
        downloads={props.downloads}
        unseen={props.downloadsUnseen}
        command={command}
        open={props.downloadsOpen}
        alone={props.downloadsAlone}
        onOpen={props.onDownloads}
        onAll={props.onDownloadsPage}
      />
      {props.sidePanel !== null && (
        <button
          type="button"
          className={cn(control, "aria-pressed:bg-muted-strong aria-pressed:text-foreground")}
          aria-label={t("desktopBrowser.sidePanel.toggle")}
          title={t("desktopBrowser.sidePanel.toggle")}
          aria-pressed={props.sidePanel.open}
          onClick={props.sidePanel.onToggle}
        >
          <Icon icon={PanelRightIcon} className="rtl:-scale-x-100" />
        </button>
      )}
      <span role="status" className="contents">
        {said !== null && (
          <span className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 text-xs font-medium text-foreground starting:opacity-0 transition-opacity duration-(--duration-state) motion-reduce:transition-none">
            <Icon icon={CheckIcon} size="sm" />
            {t(SAID[said.what])}
          </span>
        )}
      </span>
      {tab !== null && bar !== null && tab.url !== "" && (
        <QrPanel
          url={tab.url}
          anchor={bar}
          open={qr}
          onOpen={(open) => setQrOf(open ? tab.ref : null)}
          command={command}
        />
      )}
      {props.privateWindows !== undefined && (
        <PrivateWindows count={props.privateWindows} command={command} onCover={props.onCover} />
      )}
      <BrowserMenu
        tab={tab}
        command={command}
        closed={props.closed}
        mac={mac}
        onOpen={(open) => props.onCover("menu", open)}
        onScreenshot={props.onScreenshot}
        share={{ onCopyLink: copyLink, onQrCode: () => setQrOf(tab?.ref ?? null) }}
        onPrint={props.onPrint}
        app={appRow}
        onDownloads={props.onDownloadsPage}
        onHistory={props.onHistory}
        onTaskManager={props.onTaskManager}
        library={props.library}
        readingList={props.readingList}
        onFind={props.onFind}
        onSignIns={props.onSignIns}
        onNameWindow={props.onNameWindow}
      />
      <InstallAppDialog
        installing={installing}
        onClose={() => setInstallOf(null)}
        command={command}
      />
    </div>
  );
}
