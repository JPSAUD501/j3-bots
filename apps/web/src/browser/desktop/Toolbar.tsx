// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  BrowserPlace,
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopDownload,
} from "@j3-bots/desktop-bridge";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  PanelRightIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { AddressBar } from "./AddressBar";
import { type BookmarkRows, BrowserMenu } from "./BrowserMenu";
import { control, keys } from "./controls";
import { DownloadsButton } from "./DownloadsButton";
import { LoadingLine } from "./LoadingLine";
import { SiteInfo } from "./permissions/SiteInfo";

// The browser's top bar, left to right as the design has it: back, forward,
// reload, the address (with the site's info at its start, and at its end the
// zoom when it is not 100%, who is on the tab and the star), the downloads,
// the other place, and the menu. Under it, the line of a page loading.

interface ToolbarProps {
  readonly bridge: DesktopBrowserBridge;
  readonly place: BrowserPlace;
  readonly tab: DesktopBrowserTab | null;
  readonly downloads: ReadonlyArray<DesktopDownload>;
  /** A download began or ended since the person last had the list open. */
  readonly downloadsUnseen: boolean;
  readonly canReopen: boolean;
  readonly mac: boolean;
  readonly addressRef: RefObject<HTMLInputElement | null>;
  /** Who is on the tab, from the server: the faces and what they do. */
  readonly presence?: ReactNode;
  /** At the end of the address, as the key that fills a login. */
  readonly address?: ReactNode;
  /** Something of the bar lies over the page, or no longer does. */
  readonly onCover: (what: string, covers: boolean) => void;
  readonly downloadsOpen: boolean;
  /** The downloads open or close, over the page. */
  readonly onDownloads: (open: boolean) => void;
  /** The star, at the end of the address: only for a server that keeps bookmarks. */
  readonly star?: ReactNode;
  /** The menu's bookmark rows; `null` for a server that keeps no bookmarks. */
  readonly library: BookmarkRows | null;
  readonly onHistory: () => void;
  readonly onFind: () => void;
  readonly onSignIns?: (() => void) | undefined;
  /** Closes the panel beside the conversation. */
  readonly onClose?: (() => void) | undefined;
  readonly command: (command: DesktopBrowserCommand) => void;
}

export function Toolbar(props: ToolbarProps) {
  const { t } = useI18n();
  const { tab, place, command, mac } = props;
  const on = (asked: (ref: BrowserTabRef) => DesktopBrowserCommand) => () => {
    if (tab !== null) command(asked(tab.ref));
  };
  const other: BrowserPlace = place === "panel" ? "window" : "panel";
  // A site's page, not a new tab or one of the app's: its permissions, zoom and data.
  const site = tab !== null && tab.internal === null && tab.url !== "" ? tab.site : null;
  // The site info is open for the tab it was opened on, while that tab shows a site:
  // a shortcut that changes the tab closes it, and it does not open again by itself.
  const [siteInfoOf, setSiteInfoOf] = useState<BrowserTabRef | null>(null);
  const siteInfo = tab !== null && site !== null && siteInfoOf === tab.ref;
  if (siteInfoOf !== null && !siteInfo) setSiteInfoOf(null);
  const { onCover } = props;
  useEffect(() => {
    onCover("siteInfo", siteInfo);
    return () => onCover("siteInfo", false);
  }, [onCover, siteInfo]);
  return (
    <div className="relative flex h-11 shrink-0 items-center gap-0.5 border-b border-border px-1.5">
      <button
        type="button"
        className={control}
        aria-label={t("desktopBrowser.back")}
        disabled={tab?.canGoBack !== true}
        onClick={on((ref) => ({ _tag: "back", tab: ref }))}
      >
        <ArrowLeftIcon className="rtl:-scale-x-100" />
      </button>
      <button
        type="button"
        className={control}
        aria-label={t("desktopBrowser.forward")}
        disabled={tab?.canGoForward !== true}
        onClick={on((ref) => ({ _tag: "forward", tab: ref }))}
      >
        <ArrowRightIcon className="rtl:-scale-x-100" />
      </button>
      {tab?.loading === true ? (
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.stop")}
          onClick={on((ref) => ({ _tag: "stop", tab: ref }))}
        >
          <XIcon />
        </button>
      ) : (
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.reload")}
          disabled={tab === null || tab.url === ""}
          onClick={on((ref) => ({ _tag: "reload", tab: ref }))}
        >
          <RotateCwIcon />
        </button>
      )}
      <AddressBar
        bridge={props.bridge}
        tab={tab}
        place={place}
        command={command}
        addressRef={props.addressRef}
        onCover={props.onCover}
        zoom={
          tab !== null && tab.zoom !== 100 ? (
            <button
              type="button"
              className="pressable -me-1.5 h-6 shrink-0 rounded-full px-1.5 text-xs tabular-nums text-muted-foreground hover:bg-muted-strong hover:text-foreground"
              aria-label={t("desktopBrowser.zoomReset", { percent: String(tab.zoom) })}
              onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "reset" })}
            >
              {tab.zoom}%
            </button>
          ) : undefined
        }
        presence={props.presence ?? undefined}
        trailing={
          props.address === undefined ? (
            props.star
          ) : (
            <>
              {props.address}
              {props.star}
            </>
          )
        }
        leading={
          tab !== null && site !== null ? (
            <SiteInfo
              key={tab.ref}
              tab={tab}
              site={site}
              place={place}
              command={command}
              open={siteInfo}
              onOpen={(open) => setSiteInfoOf(open ? tab.ref : null)}
            />
          ) : undefined
        }
      />
      <DownloadsButton
        downloads={props.downloads}
        unseen={props.downloadsUnseen}
        command={command}
        open={props.downloadsOpen}
        onOpen={props.onDownloads}
      />
      <button
        type="button"
        className={control}
        aria-label={t(place === "panel" ? "desktopBrowser.toWindow" : "desktopBrowser.toPanel")}
        title={`${t(place === "panel" ? "desktopBrowser.toWindow" : "desktopBrowser.toPanel")} (${keys(mac, "Ctrl", "Shift", "D")})`}
        disabled={tab === null}
        onClick={on((ref) => ({ _tag: "show", tab: ref, place: other }))}
      >
        {place === "panel" ? <AppWindowIcon /> : <PanelRightIcon />}
      </button>
      <BrowserMenu
        tab={tab}
        place={place}
        command={command}
        canReopen={props.canReopen}
        mac={mac}
        onOpen={(open) => props.onCover("menu", open)}
        onDownloads={() => props.onDownloads(true)}
        onHistory={props.onHistory}
        library={props.library}
        onFind={props.onFind}
        onSignIns={props.onSignIns}
      />
      {props.onClose !== undefined && (
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.close")}
          onClick={props.onClose}
        >
          <XIcon />
        </button>
      )}
      <LoadingLine tab={tab} />
    </div>
  );
}
