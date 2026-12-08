// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { BOOKMARKS_BAR, OTHER_BOOKMARKS, type SavedTabGroup } from "@j3-bots/contracts";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { AppWindowIcon, ChevronsRightIcon, FolderIcon, Trash2Icon } from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../../app/context";
import {
  ContextMenu,
  ContextMenuPopup,
  ContextMenuTrigger,
  MenuItem,
  MenuPopup,
  MenuSubmenu,
} from "../../../components/ui/menu";
import { cn } from "../../../lib/cn";
import { barKeyDown } from "../panes";
import { SiteTile } from "../SiteTile";
import { groupTint, useGroupName } from "../TabGroups";
import { type BookmarkLink, childrenOf, type DesktopBookmarks } from "./library";
import { Icon } from "../../../components/ui/icon";

// The bookmarks bar, under the toolbar: the saved tab groups first, as
// Chrome's, then what the bar's folder holds, a folder as a menu of its own,
// what does not fit behind », and the other bookmarks, the bots' folders
// among them, at its end.

/** The width » takes once some do not fit. */
const MORE_WIDTH = 32;

/** How the person opens a bookmark: here, or in a new tab with the middle button or Ctrl. */
export type OpenBookmark = (url: string, newTab: boolean) => void;

const newTabAsked = (event: MouseEvent) => event.button === 1 || event.ctrlKey || event.metaKey;

/** The saved tab groups the bar starts with, and what the person does with one. */
export interface BarSavedGroups {
  readonly groups: ReadonlyArray<SavedTabGroup>;
  /** Whether `group` is open in one of the browser's windows. */
  readonly isOpen: (group: SavedTabGroup) => boolean;
  /** Opens `group`, or shows it where it is open; in a window of its own with `newWindow`. */
  readonly onOpen: (group: SavedTabGroup, newWindow: boolean) => void;
  readonly onDelete: (group: SavedTabGroup) => void;
}

export function BookmarksBar({
  bookmarks,
  saved,
  onOpen,
  onCover,
  onLeave,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly saved: BarSavedGroups | null;
  readonly onOpen: OpenBookmark;
  /** One of its menus lies over the page, or no longer does. */
  readonly onCover: (what: string, covers: boolean) => void;
  /** Escape in the bar: the page takes the keys again. */
  readonly onLeave: () => void;
}) {
  const { t } = useI18n();
  const { library } = bookmarks;
  const items = childrenOf(library, BOOKMARKS_BAR);
  const others = childrenOf(library, OTHER_BOOKMARKS);
  const row = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [fits, setFits] = useState(items.length);

  const measure = useEffectEvent(() => {
    const listElement = list.current;
    if (listElement === null) return;
    // Measured against all the room the items could have, so that » coming and going
    // never changes what fits.
    const start = listElement.getBoundingClientRect().left;
    const room = listElement.clientWidth + (fits < items.length ? MORE_WIDTH : 0);
    const ends = [...listElement.children].map(
      (child) => child.getBoundingClientRect().right - start,
    );
    const all = ends.every((end) => end <= room);
    setFits(all ? ends.length : ends.filter((end) => end <= room - MORE_WIDTH).length);
  });
  // After every change to what it holds, and as the bar is resized.
  useLayoutEffect(() => measure());
  useLayoutEffect(() => {
    const rowElement = row.current;
    if (rowElement === null) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(rowElement);
    return () => observer.disconnect();
  }, []);

  const hidden = items.slice(fits);
  return (
    <div
      ref={row}
      className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border px-1.5 text-xs"
      aria-label={t("desktopBrowser.library.bar")}
      role="toolbar"
      data-browser-pane="bookmarks"
      onKeyDown={(event) => barKeyDown(event, onLeave)}
    >
      {saved !== null && saved.groups.length > 0 && (
        <>
          <ul aria-label={t("desktopBrowser.tabGroups.saved")} className="flex shrink-0 gap-0.5">
            {saved.groups.map((group) => (
              <li key={group.id}>
                <SavedGroupChip group={group} saved={saved} onCover={onCover} />
              </li>
            ))}
          </ul>
          {items.length > 0 && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}
        </>
      )}
      <ul ref={list} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
        {items.map((item, index) => (
          // What does not fit stays in place unseen, to be measured, and is reached through ».
          <li key={item.id} className="shrink-0" inert={index >= fits} aria-hidden={index >= fits}>
            {item._tag === "link" ? (
              <BarLink link={item} onOpen={onOpen} />
            ) : (
              <ItemsMenu
                bookmarks={bookmarks}
                items={childrenOf(library, item.id)}
                what={item.id}
                onOpen={onOpen}
                onCover={onCover}
                trigger={
                  <>
                    <Icon icon={FolderIcon} size="sm" className="text-muted-foreground" />
                    <span className="max-w-40 truncate">{item.title}</span>
                  </>
                }
              />
            )}
          </li>
        ))}
      </ul>
      {hidden.length > 0 && (
        <ItemsMenu
          bookmarks={bookmarks}
          items={hidden}
          what="more"
          onOpen={onOpen}
          onCover={onCover}
          trigger={<Icon icon={ChevronsRightIcon} className="rtl:-scale-x-100" />}
          label={t("desktopBrowser.library.more")}
        />
      )}
      {others.length > 0 && (
        <>
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
          <ItemsMenu
            bookmarks={bookmarks}
            items={others}
            what={OTHER_BOOKMARKS}
            onOpen={onOpen}
            onCover={onCover}
            trigger={
              <>
                <Icon icon={FolderIcon} size="sm" className="text-muted-foreground" />
                <span className="truncate">{t("desktopBrowser.library.other")}</span>
              </>
            }
          />
        </>
      )}
    </div>
  );
}

const barItem =
  "ink flex h-6 max-w-48 items-center gap-1.5 rounded-full px-2 text-foreground outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent data-popup-open:bg-muted";

function BarLink({ link, onOpen }: { readonly link: BookmarkLink; readonly onOpen: OpenBookmark }) {
  const name = link.title || siteOf(link.url);
  return (
    <button
      type="button"
      className={barItem}
      title={`${name}\n${link.url}`}
      onClick={(event) => onOpen(link.url, newTabAsked(event))}
      onAuxClick={(event) => {
        if (event.button === 1) onOpen(link.url, true);
      }}
    >
      <SiteTile url={link.url} title={link.title} className="size-4 rounded text-[0.5rem]" />
      <span className="truncate">{name}</span>
    </button>
  );
}

/**
 * A saved group on the bar, in its color and with its name, as Chrome's: a
 * press opens it, or shows it where it is open; its right-click opens it in
 * a window of its own, or deletes it.
 */
function SavedGroupChip({
  group,
  saved,
  onCover,
}: {
  readonly group: SavedTabGroup;
  readonly saved: BarSavedGroups;
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const { t, plural } = useI18n();
  const name = useGroupName()(group);
  const covers = `savedGroup:${group.id}`;
  useEffect(() => () => onCover(covers, false), [covers, onCover]);
  const open = saved.isOpen(group);
  const chip = (
    <button
      type="button"
      style={groupTint(group)}
      aria-label={`${name} · ${plural("desktopBrowser.tabGroups.count", group.tabs.length)}`}
      title={`${name}\n${plural("desktopBrowser.tabGroups.count", group.tabs.length)}`}
      onClick={() => saved.onOpen(group, false)}
      className={cn(
        "pressable flex h-6 max-w-40 items-center gap-1.5 rounded-md px-2 font-medium text-foreground outline-none focus-visible:outline-2 focus-visible:outline-accent data-popup-open:brightness-95",
        group.title === ""
          ? "hover:bg-muted"
          : "bg-(--group-soft) ring-1 ring-(--group) ring-inset hover:brightness-95",
      )}
    >
      {group.title === "" ? (
        <span aria-hidden className="size-3 rounded-full bg-(--group)" />
      ) : (
        <span className="truncate">{group.title}</span>
      )}
    </button>
  );
  return (
    <ContextMenu onOpenChange={(next) => onCover(covers, next)}>
      <ContextMenuTrigger render={chip} />
      <ContextMenuPopup>
        <MenuItem icon={<Icon icon={AppWindowIcon} />} onClick={() => saved.onOpen(group, true)}>
          {t(
            open
              ? "desktopBrowser.tabGroups.toNewWindow"
              : "desktopBrowser.tabGroups.openInNewWindow",
          )}
        </MenuItem>
        <MenuItem
          icon={<Icon icon={Trash2Icon} />}
          destructive
          onClick={() => saved.onDelete(group)}
        >
          {t("desktopBrowser.tabGroups.deleteSaved")}
        </MenuItem>
      </ContextMenuPopup>
    </ContextMenu>
  );
}

/** A menu of `items`, opened from `trigger` on the bar. */
function ItemsMenu({
  bookmarks,
  items,
  what,
  trigger,
  label,
  onOpen,
  onCover,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly items: ReturnType<typeof childrenOf>;
  /** What the menu is, to say it covers the page. */
  readonly what: string;
  readonly trigger: ReactNode;
  readonly label?: string;
  readonly onOpen: OpenBookmark;
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const covers = `bookmarks:${what}`;
  // A menu taken away while open, as the bar hides or the folder goes, covers the page no more.
  useEffect(() => () => onCover(covers, false), [covers, onCover]);
  return (
    <MenuPrimitive.Root onOpenChange={(open) => onCover(covers, open)}>
      <MenuPrimitive.Trigger className={barItem} aria-label={label}>
        {trigger}
      </MenuPrimitive.Trigger>
      <MenuPopup side="bottom">
        <MenuRows bookmarks={bookmarks} items={items} onOpen={onOpen} />
      </MenuPopup>
    </MenuPrimitive.Root>
  );
}

/** A folder's own as a menu's rows: a bookmark opens, a folder opens beside. */
function MenuRows({
  bookmarks,
  items,
  onOpen,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly items: ReturnType<typeof childrenOf>;
  readonly onOpen: OpenBookmark;
}) {
  const { t } = useI18n();
  if (items.length === 0) {
    return <p className="px-2.5 py-2 text-muted-foreground">{t("desktopBrowser.library.empty")}</p>;
  }
  return items.map((item) =>
    item._tag === "link" ? (
      <MenuItem
        key={item.id}
        icon={
          <SiteTile url={item.url} title={item.title} className="size-4 rounded text-[0.5rem]" />
        }
        onClick={() => onOpen(item.url, false)}
      >
        <span className="max-w-72 truncate">{item.title || siteOf(item.url)}</span>
      </MenuItem>
    ) : (
      <MenuSubmenu key={item.id} label={item.title} icon={<Icon icon={FolderIcon} />}>
        <MenuRows
          bookmarks={bookmarks}
          items={childrenOf(bookmarks.library, item.id)}
          onOpen={onOpen}
        />
      </MenuSubmenu>
    ),
  );
}
