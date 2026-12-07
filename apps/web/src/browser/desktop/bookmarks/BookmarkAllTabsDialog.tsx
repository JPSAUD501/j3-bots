// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { type BookmarkId, BOOKMARKS_BAR, MAX_BOOKMARK_TITLE_LENGTH } from "@j3-bots/contracts";
import { useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { alertPanel, dialogBackdrop, dialogTitle } from "../../../components/ui/dialog";
import { lineField } from "../../../components/ui/field";
import { useHeldWhileClosing } from "../../../lib/useHeldWhileClosing";
import { FolderOptions } from "./FolderOptions";
import { type DesktopBookmarks, folderChoices, type PageToBookmark } from "./library";

// Chrome's "Bookmark all tabs" (Ctrl+Shift+D, or the tab's menu): a new
// folder, named and placed here, that holds a bookmark for each page of the
// window's tabs, in their order.

export function BookmarkAllTabsDialog({
  bookmarks,
  pages,
  selectedOnly,
  onClose,
}: {
  readonly bookmarks: DesktopBookmarks;
  /** The window's pages while the dialog is open, each once; `null` while it is closed. */
  readonly pages: ReadonlyArray<PageToBookmark> | null;
  /** The pages are those of the tabs selected, not of every tab. */
  readonly selectedOnly: boolean;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const { held, closed } = useHeldWhileClosing(pages);
  return (
    <Dialog.Root
      open={pages !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) closed();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup aria-labelledby={titleId} className={alertPanel("md")}>
          {held !== null && (
            <Form
              key={held.opening}
              bookmarks={bookmarks}
              pages={held.value}
              selectedOnly={selectedOnly}
              titleId={titleId}
              onClose={onClose}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({
  bookmarks: { library, client },
  pages,
  selectedOnly,
  titleId,
  onClose,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly pages: ReadonlyArray<PageToBookmark>;
  readonly selectedOnly: boolean;
  readonly titleId: string;
  readonly onClose: () => void;
}) {
  const { t, plural } = useI18n();
  const nameId = useId();
  const folderId = useId();
  const [name, setName] = useState(() => t("desktopBrowser.library.newFolder"));
  const [parent, setParent] = useState<BookmarkId>(BOOKMARKS_BAR);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  /**
   * What a save that failed partway kept: the folder, and how many of the
   * pages are in it. Trying again goes on from there, into that folder, so
   * no page is kept twice.
   */
  const [kept, setKept] = useState<{ readonly folder: BookmarkId; readonly pages: number } | null>(
    null,
  );
  const choices = folderChoices(library);
  const title = name.trim();

  const save = async () => {
    if (saving || title === "") return;
    setSaving(true);
    setFailed(false);
    let folder = kept?.folder ?? null;
    if (folder === null) {
      const made = await client.add(parent, { _tag: "folder", title });
      if (made._tag === "failed") {
        setSaving(false);
        setFailed(true);
        return;
      }
      folder = made.value.id;
    }
    for (let at = kept?.pages ?? 0; at < pages.length; at++) {
      const page = pages[at];
      if (page === undefined) continue;
      const added = await client.add(folder, { _tag: "link", ...page });
      if (added._tag === "failed") {
        setKept({ folder, pages: at });
        setSaving(false);
        setFailed(true);
        return;
      }
    }
    onClose();
  };

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-col gap-1">
        <Dialog.Title id={titleId} className={dialogTitle}>
          {t(
            selectedOnly ? "desktopBrowser.library.selectedTabs" : "desktopBrowser.library.allTabs",
          )}
        </Dialog.Title>
        <Dialog.Description className="text-sm text-muted-foreground">
          {plural("desktopBrowser.library.allTabs.count", pages.length)}
        </Dialog.Description>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.name")}
        </label>
        <input
          id={nameId}
          className={lineField}
          value={name}
          maxLength={MAX_BOOKMARK_TITLE_LENGTH}
          // Once the folder is made, trying again fills that one.
          readOnly={kept !== null}
          aria-invalid={title === "" || undefined}
          onChange={(event) => setName(event.currentTarget.value)}
          onFocus={(event) => event.currentTarget.select()}
          autoFocus
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={folderId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.folder")}
        </label>
        <select
          id={folderId}
          className={lineField}
          value={parent}
          disabled={kept !== null}
          onChange={(event) => {
            const picked = choices.find((choice) => choice.id === event.currentTarget.value);
            if (picked !== undefined) setParent(picked.id);
          }}
        >
          <FolderOptions choices={choices} />
        </select>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-blocked">
          {t("desktopBrowser.library.failed")}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Dialog.Close render={<Button type="button" />}>
          {t("desktopBrowser.library.cancel")}
        </Dialog.Close>
        <Button type="submit" variant="primary" disabled={saving || title === ""}>
          {t("desktopBrowser.library.save")}
        </Button>
      </div>
    </form>
  );
}
