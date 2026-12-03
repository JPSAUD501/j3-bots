// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import { type BookmarkId, MAX_BOOKMARK_TITLE_LENGTH } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { StarIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { lineField } from "../../../components/ui/field";
import { cn } from "../../../lib/cn";
import { popup } from "../controls";
import { FolderOptions } from "./FolderOptions";
import {
  type BookmarkLink,
  bookmarkFor,
  canBookmark,
  childrenOf,
  type DesktopBookmarks,
  folderChoices,
} from "./library";
import { Icon } from "../../../components/ui/icon";

// The star at the end of the address: filled when the page is bookmarked.
// Pressed, or Ctrl+D, it keeps the page on the bookmarks bar at once and
// opens a small editor for its name and folder; closing it, or bringing
// another tab to the front, keeps what was changed, and Remove takes the
// bookmark away.

export function BookmarkStar({
  bookmarks,
  tab,
  editing,
  fresh,
  onStar,
  onDone,
  mac,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly tab: DesktopBrowserTab;
  /** The bookmark the editor is open on, or `null` while it is closed. */
  readonly editing: BookmarkLink | null;
  /** The star has just kept the page: the editor says so. */
  readonly fresh: boolean;
  /** Bookmarks the page if it is not yet, and opens the editor on it. */
  readonly onStar: () => void;
  readonly onDone: () => void;
  readonly mac: boolean;
}) {
  const { t } = useI18n();
  const starred = bookmarkFor(bookmarks.library, tab.url) !== null;
  const label = t(starred ? "desktopBrowser.library.edit" : "desktopBrowser.library.star");
  // The library's own once it has it: someone else may have changed it meanwhile.
  const shown =
    editing === null
      ? null
      : (bookmarks.library.bookmarks.find(
          (bookmark): bookmark is BookmarkLink =>
            bookmark.id === editing.id && bookmark._tag === "link",
        ) ?? editing);
  const [draft, setDraft] = useState<Draft | null>(null);
  const current: Draft | null =
    shown === null
      ? null
      : draft?.id === shown.id
        ? draft
        : { id: shown.id, name: shown.title, folder: shown.parent };
  const close = () => {
    setDraft(null);
    onDone();
  };
  /** Keeps what was changed in the editor open now, if anything was. */
  const keep = () => {
    if (shown === null || current === null) return;
    const title = current.name.trim();
    if (title !== shown.title) void bookmarks.client.edit(shown.id, title);
    if (current.folder !== shown.parent) {
      const index = childrenOf(bookmarks.library, current.folder).length;
      void bookmarks.client.move(shown.id, current.folder, index);
    }
  };
  /** Keeps what was changed, then closes: by Done, Enter, or leaving the editor. */
  const save = () => {
    keep();
    close();
  };
  // The star is the front tab's: another tab in front takes this one away,
  // with the editor open, and what was changed in it is kept as it goes.
  const keepOnLeaving = useRef<(() => void) | null>(null);
  useEffect(() => {
    keepOnLeaving.current = shown === null ? null : keep;
  });
  useEffect(() => () => keepOnLeaving.current?.(), []);
  return (
    <Popover.Root
      open={shown !== null}
      onOpenChange={(open) => {
        if (open) onStar();
        else save();
      }}
    >
      <Popover.Trigger
        className="pressable-round -me-1.5 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground disabled:opacity-40"
        aria-label={label}
        title={`${label} (${mac ? "⌘D" : "Ctrl+D"})`}
        disabled={!canBookmark(tab.url)}
      >
        <Icon icon={StarIcon} className={cn(starred && "fill-current text-foreground")} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={10} className="z-50">
          <Popover.Popup className={cn(popup, "w-80 p-4")}>
            {current !== null && (
              <Editor
                library={bookmarks}
                draft={current}
                fresh={fresh}
                onChange={setDraft}
                onSave={save}
                onRemove={() => {
                  void bookmarks.client.remove(current.id);
                  close();
                }}
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What the editor holds for a bookmark until it closes. */
interface Draft {
  readonly id: BookmarkId;
  readonly name: string;
  readonly folder: BookmarkId;
}

function Editor({
  library: { library },
  draft,
  fresh,
  onChange,
  onSave,
  onRemove,
}: {
  readonly library: DesktopBookmarks;
  readonly draft: Draft;
  readonly fresh: boolean;
  readonly onChange: (draft: Draft) => void;
  readonly onSave: () => void;
  readonly onRemove: () => void;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const folderId = useId();
  const choices = folderChoices(library);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <Popover.Title className="font-medium">
        {t(fresh ? "desktopBrowser.library.added" : "desktopBrowser.library.edit")}
      </Popover.Title>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.name")}
        </label>
        <input
          id={nameId}
          className={lineField}
          value={draft.name}
          maxLength={MAX_BOOKMARK_TITLE_LENGTH}
          onChange={(event) => onChange({ ...draft, name: event.currentTarget.value })}
          // The name is what is changed most: the editor starts there, all of it chosen.
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={folderId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.folder")}
        </label>
        <select
          id={folderId}
          className={lineField}
          value={draft.folder}
          onChange={(event) => {
            const picked = choices.find((choice) => choice.id === event.currentTarget.value);
            if (picked !== undefined) onChange({ ...draft, folder: picked.id });
          }}
        >
          <FolderOptions choices={choices} />
        </select>
      </div>
      <div className="mt-1 flex justify-end gap-2">
        <Button type="button" variant="destructive-outline" size="sm" onClick={onRemove}>
          {t("desktopBrowser.library.remove")}
        </Button>
        <Button type="submit" variant="primary" size="sm">
          {t("desktopBrowser.library.done")}
        </Button>
      </div>
    </form>
  );
}
