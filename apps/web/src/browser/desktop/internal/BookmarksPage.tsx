// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  type Bookmark,
  type BookmarkId,
  BOOKMARKS_BAR,
  type BookmarkMaker,
  isBookmarkRoot,
} from "@j3-bots/contracts";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { EllipsisIcon, FolderIcon, FolderPlusIcon, SearchIcon, SearchXIcon } from "lucide-react";
import { type DragEvent, useState } from "react";
import { useBots, useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty";
import { ConfirmDialog } from "../../../components/ui/confirm";
import { lineField } from "../../../components/ui/field";
import { MenuItem, MenuPopup, MenuSeparator } from "../../../components/ui/menu";
import { cn } from "../../../lib/cn";
import { BookmarkDialog, type BookmarkDialogAsk } from "../bookmarks/BookmarkDialog";
import type { OpenBookmark } from "../bookmarks/BookmarksBar";
import {
  childrenOf,
  type DesktopBookmarks,
  folderChoices,
  isWithin,
  rootName,
  searchBookmarks,
} from "../bookmarks/library";
import { SiteTile } from "../SiteTile";
import { Icon } from "../../../components/ui/icon";

// The bookmark manager, a page of the app's own in a tab: the folders on one
// side, what the chosen one holds on the other, or what a search finds in
// all of them. Rows are dragged to sort them or onto a folder to move them;
// each row's menu edits, moves and deletes it, for those who do not drag.

/** Where a dragged row would land: before or after a row, or into a folder. */
type DropAt =
  | { readonly where: "before" | "after"; readonly row: BookmarkId }
  | { readonly where: "into"; readonly folder: BookmarkId };

export function BookmarksPage({
  bookmarks,
  onOpen,
}: {
  readonly bookmarks: DesktopBookmarks | null;
  readonly onOpen: OpenBookmark;
}) {
  const { t } = useI18n();
  if (bookmarks === null) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <p className="max-w-sm text-center text-sm text-muted-foreground">
          {t("desktopBrowser.library.unavailable")}
        </p>
      </div>
    );
  }
  return <Manager bookmarks={bookmarks} onOpen={onOpen} />;
}

function Manager({
  bookmarks,
  onOpen,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly onOpen: OpenBookmark;
}) {
  const { t } = useI18n();
  const { library, client } = bookmarks;
  const [chosen, setChosen] = useState<BookmarkId>(BOOKMARKS_BAR);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState<BookmarkId | null>(null);
  const [dropAt, setDropAt] = useState<DropAt | null>(null);
  const [asked, setAsked] = useState<BookmarkDialogAsk | null>(null);
  const [deleting, setDeleting] = useState<Bookmark | null>(null);

  const byId = new Map(library.bookmarks.map((bookmark) => [bookmark.id, bookmark]));
  // A folder deleted elsewhere leaves the bar chosen.
  const folder =
    isBookmarkRoot(chosen) || byId.get(chosen)?._tag === "folder" ? chosen : BOOKMARKS_BAR;
  const searching = query.trim() !== "";
  const rows: ReadonlyArray<Bookmark> = searching
    ? searchBookmarks(library, query)
    : childrenOf(library, folder);

  const folderName = (id: BookmarkId) => {
    const root = rootName(id);
    if (root !== null) return t(root);
    return byId.get(id)?.title ?? "";
  };

  /** Moves `id` to `index` among the folder's own, itself aside. */
  const moveTo = (id: BookmarkId, parent: BookmarkId, index: number) =>
    void client.move(id, parent, Math.max(0, index));
  const siblingsOf = (id: BookmarkId, parent: BookmarkId) =>
    childrenOf(library, parent)
      .map((each) => each.id)
      .filter((each) => each !== id);

  /** Whether the dragged row may land into `target`: never into itself or what lies in it. */
  const canInto = (target: BookmarkId) =>
    dragging !== null &&
    byId.get(dragging)?.parent !== target &&
    !isWithin(library, target, dragging);

  const drop = () => {
    if (dragging === null || dropAt === null) return;
    if (dropAt.where === "into") {
      if (canInto(dropAt.folder))
        moveTo(dragging, dropAt.folder, childrenOf(library, dropAt.folder).length);
    } else {
      const row = byId.get(dropAt.row);
      if (row === undefined || row.id === dragging) return;
      if (isWithin(library, row.parent, dragging)) return;
      const index = siblingsOf(dragging, row.parent).indexOf(row.id);
      moveTo(dragging, row.parent, dropAt.where === "before" ? index : index + 1);
    }
  };
  const endDrag = () => {
    setDragging(null);
    setDropAt(null);
  };
  const over = (event: DragEvent, at: DropAt | null) => {
    if (dragging === null || at === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropAt(at);
  };
  /** Over a row: its upper half drops before it, its lower half after; a folder's middle drops into it. */
  const overRow = (event: DragEvent<HTMLElement>, row: Bookmark) => {
    if (searching || row.id === dragging) return;
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const at = (event.clientY - top) / height;
    if (row._tag === "folder" && at > 0.25 && at < 0.75) {
      over(event, canInto(row.id) ? { where: "into", folder: row.id } : null);
    } else over(event, { where: at < 0.5 ? "before" : "after", row: row.id });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-3">
        <h1 className="display-type text-xl">{t("desktopBrowser.library.bookmarks")}</h1>
        <label className="relative ms-auto w-full max-w-xs">
          <span className="sr-only">{t("desktopBrowser.library.search")}</span>
          <Icon
            icon={SearchIcon}
            className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            className={cn(lineField, "ps-9")}
            placeholder={t("desktopBrowser.library.search")}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <Button size="sm" onClick={() => setAsked({ _tag: "newFolder", parent: folder })}>
          <Icon icon={FolderPlusIcon} size="sm" />
          {t("desktopBrowser.library.newFolder")}
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t("desktopBrowser.library.folders")}
          className="w-56 shrink-0 overflow-y-auto border-e border-border p-2"
        >
          <ul className="flex flex-col">
            {folderChoices(library).map((choice) => (
              <li key={choice.id}>
                <button
                  type="button"
                  aria-current={!searching && choice.id === folder ? "page" : undefined}
                  onClick={() => {
                    setChosen(choice.id);
                    setQuery("");
                  }}
                  onDragOver={(event) =>
                    over(event, canInto(choice.id) ? { where: "into", folder: choice.id } : null)
                  }
                  onDragLeave={() => setDropAt(null)}
                  onDrop={(event) => {
                    event.preventDefault();
                    drop();
                    endDrag();
                  }}
                  style={{ paddingInlineStart: `${0.625 + choice.depth * 0.875}rem` }}
                  className={cn(
                    "flex h-8 w-full items-center gap-2 rounded-md pe-2.5 text-start text-sm hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium",
                    dropAt?.where === "into" &&
                      dropAt.folder === choice.id &&
                      "bg-accent/15 outline-2 outline-accent",
                  )}
                >
                  <Icon icon={FolderIcon} className="text-muted-foreground" />
                  <span className="truncate">{choice.folder?.title ?? folderName(choice.id)}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section
          aria-label={searching ? t("desktopBrowser.library.search") : folderName(folder)}
          className="min-w-0 flex-1 overflow-y-auto p-2"
        >
          {rows.length === 0 ? (
            <EmptyState
              icon={searching ? SearchXIcon : FolderIcon}
              title={
                searching
                  ? t("desktopBrowser.library.noMatch", { text: query.trim() })
                  : t("desktopBrowser.library.empty")
              }
            />
          ) : (
            <ul className="flex flex-col">
              {rows.map((row, index) => (
                <li
                  key={row.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData(
                      "text/plain",
                      row._tag === "link" ? row.url : row.title,
                    );
                    setDragging(row.id);
                  }}
                  onDragEnd={endDrag}
                  onDragOver={(event) => overRow(event, row)}
                  onDrop={(event) => {
                    event.preventDefault();
                    drop();
                    endDrag();
                  }}
                  className={cn(
                    "relative flex items-center gap-1 rounded-md hover:bg-muted",
                    row.id === dragging && "opacity-50",
                    dropAt?.where === "into" &&
                      dropAt.folder === row.id &&
                      "bg-accent/15 outline-2 outline-accent",
                  )}
                >
                  {dropAt !== null && dropAt.where !== "into" && dropAt.row === row.id && (
                    <span
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-accent",
                        dropAt.where === "before" ? "-top-px" : "-bottom-px",
                      )}
                    />
                  )}
                  <Row
                    row={row}
                    folderOf={searching ? folderName(row.parent) : null}
                    holds={row._tag === "folder" ? childrenOf(library, row.id).length : null}
                    onOpen={() => {
                      if (row._tag === "link") onOpen(row.url, false);
                      else {
                        setChosen(row.id);
                        setQuery("");
                      }
                    }}
                  />
                  <RowMenu
                    row={row}
                    onOpenNewTab={row._tag === "link" ? () => onOpen(row.url, true) : null}
                    onEdit={() => setAsked({ _tag: "edit", bookmark: row })}
                    onMove={searching ? null : (by) => moveTo(row.id, row.parent, index + by)}
                    first={index === 0}
                    last={index === rows.length - 1}
                    onDelete={() => {
                      if (row._tag === "folder" && childrenOf(library, row.id).length > 0)
                        setDeleting(row);
                      else void client.remove(row.id);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <BookmarkDialog bookmarks={bookmarks} asked={asked} onClose={() => setAsked(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t("desktopBrowser.library.deleteFolder", { name: deleting?.title ?? "" })}
        body={t("desktopBrowser.library.deleteFolderBody")}
        cancel={t("desktopBrowser.library.cancel")}
        confirm={t("desktopBrowser.library.delete")}
        onConfirm={() => {
          if (deleting !== null) void client.remove(deleting.id);
        }}
      />
    </div>
  );
}

/** Who added a bookmark, when it was a bot: by its name, or "a bot" once it was deleted. */
function useMakerName() {
  const { t } = useI18n();
  const bots = useBots();
  return (maker: BookmarkMaker): string | null =>
    maker._tag === "person"
      ? null
      : ((maker.botId === null ? undefined : bots.get(maker.botId)?.profile.name) ??
        t("desktopBrowser.library.aBot"));
}

function Row({
  row,
  folderOf,
  holds,
  onOpen,
}: {
  readonly row: Bookmark;
  /** While searching, the folder it sits in. */
  readonly folderOf: string | null;
  /** How many a folder holds. */
  readonly holds: number | null;
  readonly onOpen: () => void;
}) {
  const { t, plural } = useI18n();
  const bots = useBots();
  const makerName = useMakerName();
  const maker = makerName(row.addedBy);
  const details =
    row._tag === "link"
      ? [
          folderOf ?? row.url,
          maker === null ? null : t("desktopBrowser.library.addedBy", { name: maker }),
        ]
      : [
          row.ownedBy === null
            ? null
            : t("desktopBrowser.library.botFolder", {
                name: bots.get(row.ownedBy)?.profile.name ?? t("desktopBrowser.library.aBot"),
              }),
        ];
  const shown = details.filter((detail) => detail !== null).join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-1.5 text-start text-sm outline-none focus-visible:outline-2 focus-visible:outline-accent"
    >
      {row._tag === "link" ? (
        <SiteTile url={row.url} title={row.title} />
      ) : (
        <Icon icon={FolderIcon} size="lg" className="text-muted-foreground" />
      )}
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate">
          {row._tag === "link" ? row.title || siteOf(row.url) : row.title}
        </span>
        {shown !== "" && <span className="truncate text-xs text-muted-foreground">{shown}</span>}
      </span>
      {holds !== null && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {plural("desktopBrowser.library.holds", holds)}
        </span>
      )}
    </button>
  );
}

function RowMenu({
  row,
  onOpenNewTab,
  onEdit,
  onMove,
  first,
  last,
  onDelete,
}: {
  readonly row: Bookmark;
  readonly onOpenNewTab: (() => void) | null;
  readonly onEdit: () => void;
  /** Moves it up or down its folder; `null` while searching. */
  readonly onMove: ((by: -1 | 1) => void) | null;
  readonly first: boolean;
  readonly last: boolean;
  readonly onDelete: () => void;
}) {
  const { t } = useI18n();
  const name = row.title || (row._tag === "link" ? siteOf(row.url) : "");
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger
        className="pressable-round me-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground"
        aria-label={t("desktopBrowser.library.actions", { name })}
      >
        <Icon icon={EllipsisIcon} />
      </MenuPrimitive.Trigger>
      <MenuPopup side="bottom" align="end">
        {onOpenNewTab !== null && (
          <MenuItem onClick={onOpenNewTab}>{t("desktopBrowser.library.openNewTab")}</MenuItem>
        )}
        <MenuItem onClick={onEdit}>{t("desktopBrowser.library.editRow")}</MenuItem>
        {onMove !== null && !first && (
          <MenuItem onClick={() => onMove(-1)}>{t("desktopBrowser.library.moveUp")}</MenuItem>
        )}
        {onMove !== null && !last && (
          <MenuItem onClick={() => onMove(1)}>{t("desktopBrowser.library.moveDown")}</MenuItem>
        )}
        <MenuSeparator />
        <MenuItem destructive onClick={onDelete}>
          {t("desktopBrowser.library.delete")}
        </MenuItem>
      </MenuPopup>
    </MenuPrimitive.Root>
  );
}
