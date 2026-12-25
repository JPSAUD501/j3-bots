// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopClosed,
  DevToolsDock,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import {
  AppWindowIcon,
  EllipsisIcon,
  type LucideIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PanelRightIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useId, useRef } from "react";
import { useI18n } from "../../app/context";
import { Kbd } from "../../components/ui/kbd";
import { MenuItem, MenuSeparator, MenuSubmenu } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import { control, keys, popup } from "./controls";
import { Icon } from "../../components/ui/icon";
import { usePageNamer } from "./internal/InternalPage";
import { CLOSED_LISTED, ClosedRow } from "./RecentlyClosed";

// The browser's menu: its rows in groups, a line between each two. A group
// with no row for the tab in front is left out, with its line. Its History
// opens the history page and lists what was closed to open again, as
// Chrome's, the last closed first, on Ctrl+Shift+T.

type MenuEntry =
  | {
      readonly _tag: "item";
      readonly key: string;
      readonly label: string;
      /** The keys that do the same, as `keys` takes them. */
      readonly shortcut?: ReadonlyArray<string>;
      readonly onClick: () => void;
    }
  /** A row of its own controls, not a command. */
  | { readonly _tag: "row"; readonly key: string; readonly row: ReactNode };

/** What the menu's bookmark rows do, and whether the bar is shown. */
export interface BookmarkRows {
  readonly onStar: () => void;
  /** The page in front can be bookmarked. */
  readonly canStar: boolean;
  /** Opens "Bookmark all tabs" on the window's pages; `null` while no tab's page can be bookmarked. */
  readonly onAllTabs: (() => void) | null;
  readonly barShown: boolean;
  readonly onBar: () => void;
  readonly onManager: () => void;
}

/** What the menu's reading list rows do. */
export interface ReadingListRows {
  /** The page in front can go on the reading list. */
  readonly canAdd: boolean;
  readonly onAdd: () => void;
  readonly onShow: () => void;
}

/** A row's words, and the keys that do the same at its end. */
function Labelled({ label, keys: shown }: { readonly label: string; readonly keys: string }) {
  return (
    <span className="flex items-center gap-4">
      {label}
      <Kbd className="ms-auto">{shown}</Kbd>
    </span>
  );
}

export function BrowserMenu({
  tab,
  command,
  closed,
  mac,
  onOpen,
  onDownloads,
  onHistory,
  onTaskManager,
  library,
  readingList,
  onFind,
  onSignIns,
  onScreenshot,
  share,
  onPrint,
  onNameWindow,
  app,
}: {
  readonly tab: DesktopBrowserTab | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** What was closed that can be opened again, the last closed first. */
  readonly closed: ReadonlyArray<DesktopClosed>;
  readonly mac: boolean;
  /** The menu opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
  readonly onDownloads: () => void;
  readonly onHistory: () => void;
  /** Opens the task manager. */
  readonly onTaskManager: () => void;
  /** The bookmark rows; `null` for a server that keeps no bookmarks. */
  readonly library: BookmarkRows | null;
  /** The reading list rows; `null` for a server that keeps no reading list. */
  readonly readingList: ReadingListRows | null;
  readonly onFind: () => void;
  readonly onSignIns?: (() => void) | undefined;
  /** Opens the screenshot panel. */
  readonly onScreenshot: () => void;
  /** What Save and share does beside saving: copying the page's link, and its QR code. */
  readonly share: {
    readonly onCopyLink: () => void;
    readonly onQrCode: () => void;
  };
  /** Opens the print preview of the tab's page. */
  readonly onPrint: () => void;
  /** Asks the person for the window's name, as Chrome's "Name window". */
  readonly onNameWindow: () => void;
  /** Installing the page as an app, or opening it in the app installed for it: what the row says and does. */
  readonly app: { readonly label: string; readonly onClick: () => void } | null;
}) {
  const { t } = useI18n();
  // The menu's button, under which the system's share menu opens.
  const trigger = useRef<HTMLButtonElement>(null);
  const named = usePageNamer();
  const groups: ReadonlyArray<ReadonlyArray<MenuEntry>> = [
    [
      {
        _tag: "item",
        key: "newTab",
        label: t("desktopBrowser.newTab"),
        shortcut: ["Ctrl", "T"],
        onClick: () => command({ _tag: "open" }),
      },
      {
        _tag: "item",
        key: "newWindow",
        label: t("desktopBrowser.newWindow"),
        shortcut: ["Ctrl", "N"],
        onClick: () => command({ _tag: "newWindow", kind: "shared" }),
      },
      {
        _tag: "item",
        key: "newPrivateWindow",
        label: t("desktopBrowser.newPrivateWindow"),
        shortcut: ["Ctrl", "Shift", "N"],
        onClick: () => command({ _tag: "newWindow", kind: "private" }),
      },
      {
        _tag: "item",
        key: "nameWindow",
        label: t("desktopBrowser.nameWindow"),
        onClick: onNameWindow,
      },
    ],
    tab === null
      ? []
      : [
          {
            _tag: "row",
            key: "zoom",
            row: (
              <div className="flex h-9 items-center gap-2 px-2.5">
                <span className="flex-1">{t("desktopBrowser.menu.zoom")}</span>
                <button
                  type="button"
                  className={control}
                  aria-label={t("desktopBrowser.menu.zoomOut")}
                  onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "out" })}
                >
                  −
                </button>
                <span className="w-10 text-center tabular-nums">{tab.zoom}%</span>
                <button
                  type="button"
                  className={control}
                  aria-label={t("desktopBrowser.menu.zoomIn")}
                  onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "in" })}
                >
                  +
                </button>
              </div>
            ),
          },
          {
            _tag: "item",
            key: "find",
            label: t("desktopBrowser.menu.find"),
            shortcut: ["Ctrl", "F"],
            onClick: onFind,
          },
          ...(tab.url === "" || tab.internal !== null
            ? []
            : [
                {
                  _tag: "row",
                  key: "share",
                  row: (
                    // Chrome's Cast, save and share, with no casting to offer.
                    <MenuSubmenu label={t("desktopBrowser.share.menu")}>
                      <MenuItem onClick={() => command({ _tag: "savePage", tab: tab.ref })}>
                        <Labelled
                          label={t("desktopBrowser.menu.savePage")}
                          keys={keys(mac, "Ctrl", "S")}
                        />
                      </MenuItem>
                      {app !== null && <MenuItem onClick={app.onClick}>{app.label}</MenuItem>}
                      <MenuSeparator />
                      <MenuItem onClick={share.onCopyLink}>
                        {t("desktopBrowser.share.copyLink")}
                      </MenuItem>
                      <MenuItem onClick={share.onQrCode}>
                        {t("desktopBrowser.share.qrCode")}
                      </MenuItem>
                      {/* The system's share menu: a Mac's, the one the app can open. */}
                      {mac && (
                        <MenuItem
                          onClick={() => {
                            const box = trigger.current?.getBoundingClientRect();
                            command({
                              _tag: "share",
                              tab: tab.ref,
                              at: { x: box?.left ?? 0, y: box?.bottom ?? 0 },
                            });
                          }}
                        >
                          {t("desktopBrowser.share.share")}
                        </MenuItem>
                      )}
                    </MenuSubmenu>
                  ),
                } satisfies MenuEntry,
              ]),
          {
            _tag: "item",
            key: "print",
            label: t("desktopBrowser.menu.print"),
            shortcut: ["Ctrl", "P"],
            onClick: onPrint,
          },
          {
            _tag: "item",
            key: "savePdf",
            label: t("desktopBrowser.inPage.savePdf"),
            onClick: () => command({ _tag: "savePdf", tab: tab.ref }),
          },
          ...(tab.url === ""
            ? []
            : [
                {
                  _tag: "item",
                  key: "screenshot",
                  label: t("desktopBrowser.screenshot.menu"),
                  shortcut: ["Ctrl", "Shift", "S"],
                  onClick: onScreenshot,
                } satisfies MenuEntry,
              ]),
          {
            _tag: "item",
            key: "fullscreen",
            label: t("desktopBrowser.inPage.fullscreen"),
            shortcut: mac ? ["⌃", "Ctrl", "F"] : ["F11"],
            onClick: () => command({ _tag: "fullscreen" }),
          },
          {
            _tag: "item",
            key: "devTools",
            label: t("desktopBrowser.menu.devTools"),
            shortcut: mac ? ["⌥", "Ctrl", "I"] : ["Ctrl", "Shift", "I"],
            onClick: () => command({ _tag: "devTools", tab: tab.ref }),
          },
          {
            _tag: "item",
            key: "taskManager",
            label: t("desktopBrowser.menu.taskManager"),
            ...(mac ? {} : { shortcut: ["Shift", "Esc"] }),
            onClick: onTaskManager,
          },
          ...(tab.devTools === null
            ? []
            : [
                {
                  _tag: "row",
                  key: "devToolsDock",
                  row: <DockSide tab={tab.ref} dock={tab.devTools} command={command} />,
                } satisfies MenuEntry,
              ]),
        ],
    [
      {
        _tag: "row",
        key: "history",
        row: (
          <MenuSubmenu label={t("desktopBrowser.menu.history")}>
            <MenuItem onClick={onHistory}>
              <Labelled
                label={t("desktopBrowser.menu.history")}
                keys={keys(mac, "Ctrl", mac ? "Y" : "H")}
              />
            </MenuItem>
            {closed.length > 0 && (
              <>
                <MenuSeparator />
                <MenuPrimitive.Group>
                  <MenuPrimitive.GroupLabel className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
                    {t("desktopBrowser.menu.recentlyClosed")}
                  </MenuPrimitive.GroupLabel>
                  {closed.slice(0, CLOSED_LISTED).map((entry, index) => (
                    <MenuItem
                      key={entry.id}
                      onClick={() => command({ _tag: "reopen", entry: entry.id })}
                    >
                      <span className="flex max-w-80 min-w-60 items-center gap-4">
                        <ClosedRow entry={entry} named={named} />
                        {/* The last closed is what the keys open again. */}
                        {index === 0 && (
                          <Kbd className="shrink-0">{keys(mac, "Ctrl", "Shift", "T")}</Kbd>
                        )}
                      </span>
                    </MenuItem>
                  ))}
                </MenuPrimitive.Group>
              </>
            )}
          </MenuSubmenu>
        ),
      },
      {
        _tag: "item",
        key: "downloads",
        label: t("desktopBrowser.downloads"),
        shortcut: ["Ctrl", "J"],
        onClick: onDownloads,
      },
      ...(library === null
        ? []
        : [
            {
              _tag: "row",
              key: "bookmarks",
              row: (
                <MenuSubmenu label={t("desktopBrowser.library.bookmarks")}>
                  {library.canStar && (
                    <MenuItem onClick={library.onStar}>
                      <Labelled
                        label={t("desktopBrowser.library.star")}
                        keys={keys(mac, "Ctrl", "D")}
                      />
                    </MenuItem>
                  )}
                  {library.onAllTabs !== null && (
                    <MenuItem onClick={library.onAllTabs}>
                      <Labelled
                        label={t("desktopBrowser.library.allTabs.row")}
                        keys={keys(mac, "Ctrl", "Shift", "D")}
                      />
                    </MenuItem>
                  )}
                  <MenuItem onClick={library.onBar} checked={library.barShown}>
                    <Labelled
                      label={t("desktopBrowser.library.showBar")}
                      keys={keys(mac, "Ctrl", "Shift", "B")}
                    />
                  </MenuItem>
                  <MenuItem onClick={library.onManager}>
                    <Labelled
                      label={t("desktopBrowser.library.manager")}
                      keys={keys(mac, "Ctrl", "Shift", "O")}
                    />
                  </MenuItem>
                </MenuSubmenu>
              ),
            } satisfies MenuEntry,
          ]),
      ...(readingList === null
        ? []
        : [
            {
              _tag: "row",
              key: "readingList",
              row: (
                <MenuSubmenu label={t("desktopBrowser.readingList.title")}>
                  {readingList.canAdd && (
                    <MenuItem onClick={readingList.onAdd}>
                      {t("desktopBrowser.readingList.add")}
                    </MenuItem>
                  )}
                  <MenuItem onClick={readingList.onShow}>
                    {t("desktopBrowser.readingList.show")}
                  </MenuItem>
                </MenuSubmenu>
              ),
            } satisfies MenuEntry,
          ]),
      {
        _tag: "item",
        key: "sites",
        label: t("desktopBrowser.permissions.settings"),
        onClick: () => command({ _tag: "openPage", page: "sites" }),
      },
      {
        _tag: "item",
        key: "extensions",
        label: t("desktopBrowser.extensions"),
        onClick: () => command({ _tag: "openPage", page: "extensions" }),
      },
      {
        _tag: "item",
        key: "apps",
        label: t("desktopBrowser.apps"),
        onClick: () => command({ _tag: "openPage", page: "apps" }),
      },
      ...(onSignIns === undefined
        ? []
        : [
            {
              _tag: "item",
              key: "signIns",
              label: t("desktopBrowser.menu.signIns"),
              onClick: onSignIns,
            } satisfies MenuEntry,
          ]),
      {
        _tag: "item",
        key: "settings",
        label: t("settings.title"),
        onClick: () => command({ _tag: "settings", at: "browser" }),
      },
    ],
  ];
  const shown = groups.filter((group) => group.length > 0);
  return (
    <MenuPrimitive.Root onOpenChange={onOpen}>
      <MenuPrimitive.Trigger
        ref={trigger}
        className={control}
        aria-label={t("desktopBrowser.menu")}
      >
        <Icon icon={EllipsisIcon} />
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <MenuPrimitive.Popup className={cn(popup, "min-w-60")}>
            {shown.map((group, index) => (
              <Fragment key={group[0]?.key}>
                {index > 0 && <MenuSeparator />}
                {group.map((entry) =>
                  entry._tag === "row" ? (
                    <Fragment key={entry.key}>{entry.row}</Fragment>
                  ) : (
                    <MenuItem key={entry.key} onClick={entry.onClick}>
                      {entry.shortcut === undefined ? (
                        entry.label
                      ) : (
                        <Labelled label={entry.label} keys={keys(mac, ...entry.shortcut)} />
                      )}
                    </MenuItem>
                  ),
                )}
              </Fragment>
            ))}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** The dock sides, as Chrome's developer tools list them, each with its icon. */
const DOCK_SIDES: ReadonlyArray<{
  readonly dock: DevToolsDock;
  readonly icon: LucideIcon;
  readonly label: KeyWith;
}> = [
  { dock: "undocked", icon: AppWindowIcon, label: "desktopBrowser.devTools.undocked" },
  { dock: "left", icon: PanelLeftIcon, label: "desktopBrowser.devTools.left" },
  { dock: "bottom", icon: PanelBottomIcon, label: "desktopBrowser.devTools.bottom" },
  { dock: "right", icon: PanelRightIcon, label: "desktopBrowser.devTools.right" },
];

/** Where the tab's open developer tools are, under their row: a window of their own or a side. */
function DockSide({
  tab,
  dock,
  command,
}: {
  readonly tab: BrowserTabRef;
  readonly dock: DevToolsDock;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="flex h-9 items-center gap-1 px-2.5">
      <span id={labelId} className="flex-1">
        {t("desktopBrowser.devTools.dockSide")}
      </span>
      {DOCK_SIDES.map((side) => (
        <button
          key={side.dock}
          type="button"
          className={cn(control, side.dock === dock && "bg-muted-strong text-foreground")}
          aria-label={t(side.label)}
          aria-pressed={side.dock === dock}
          onClick={() => command({ _tag: "devToolsDock", tab, dock: side.dock })}
        >
          <Icon icon={side.icon} />
        </button>
      ))}
    </div>
  );
}
