// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import {
  type Bookmark,
  type BookmarkId,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_BOOKMARK_URL_LENGTH,
} from "@j3-bots/contracts";
import { useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { alertPanel, dialogBackdrop, dialogTitle } from "../../../components/ui/dialog";
import { cn } from "../../../lib/cn";
import { lineField } from "../../../components/ui/field";
import { useHeldWhileClosing } from "../../../lib/useHeldWhileClosing";
import { FolderOptions } from "./FolderOptions";
import { canBookmark, childrenOf, type DesktopBookmarks, folderChoices } from "./library";

// The manager's form for a bookmark or a folder: its name, a bookmark's
// address, and the folder it is in; or a new folder's name.

/** What the form is opened for. */
export type BookmarkDialogAsk =
  | { readonly _tag: "edit"; readonly bookmark: Bookmark }
  | { readonly _tag: "newFolder"; readonly parent: BookmarkId };

export function BookmarkDialog({
  bookmarks,
  asked,
  onClose,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly asked: BookmarkDialogAsk | null;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const { held, closed } = useHeldWhileClosing(asked);
  return (
    <Dialog.Root
      open={asked !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) closed();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={cn(dialogBackdrop, "transition-none")} />
        <Dialog.Popup aria-labelledby={titleId} className={cn(alertPanel("md"), "transition-none")}>
          {held !== null && (
            <Form
              key={held.opening}
              bookmarks={bookmarks}
              asked={held.value}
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
  asked,
  titleId,
  onClose,
}: {
  readonly bookmarks: DesktopBookmarks;
  readonly asked: BookmarkDialogAsk;
  readonly titleId: string;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const urlId = useId();
  const folderId = useId();
  const editing = asked._tag === "edit" ? asked.bookmark : null;
  const [name, setName] = useState(editing?.title ?? "");
  const [url, setUrl] = useState(editing?._tag === "link" ? editing.url : "");
  const [folder, setFolder] = useState<BookmarkId>(
    asked._tag === "edit" ? asked.bookmark.parent : asked.parent,
  );
  const [failed, setFailed] = useState(false);
  // A folder cannot go into itself, nor into what lies in it.
  const choices = folderChoices(library, editing?._tag === "folder" ? editing.id : null);
  const isLink = editing?._tag === "link";
  const badUrl = isLink && !canBookmark(url.trim());
  const nameNeeded = !isLink && name.trim() === "";

  const save = async () => {
    if (badUrl || nameNeeded) return;
    const title = name.trim();
    const results =
      editing === null
        ? [await client.add(folder, { _tag: "folder", title })]
        : [
            title !== editing.title || (editing._tag === "link" && url.trim() !== editing.url)
              ? await client.edit(editing.id, title, isLink ? url.trim() : undefined)
              : null,
            folder !== editing.parent
              ? await client.move(editing.id, folder, childrenOf(library, folder).length)
              : null,
          ];
    if (results.some((result) => result?._tag === "failed")) setFailed(true);
    else onClose();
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
      <Dialog.Title id={titleId} className={dialogTitle}>
        {t(
          editing === null
            ? "desktopBrowser.library.newFolder"
            : editing._tag === "link"
              ? "desktopBrowser.library.edit"
              : "desktopBrowser.library.editFolder",
        )}
      </Dialog.Title>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.name")}
        </label>
        <input
          id={nameId}
          className={lineField}
          value={name}
          maxLength={MAX_BOOKMARK_TITLE_LENGTH}
          aria-invalid={nameNeeded || undefined}
          onChange={(event) => setName(event.currentTarget.value)}
          autoFocus
        />
      </div>
      {isLink && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={urlId} className="text-xs text-muted-foreground">
            {t("desktopBrowser.library.address")}
          </label>
          <input
            id={urlId}
            className={lineField}
            value={url}
            maxLength={MAX_BOOKMARK_URL_LENGTH}
            spellCheck={false}
            aria-invalid={badUrl || undefined}
            aria-describedby={badUrl ? `${urlId}-problem` : undefined}
            onChange={(event) => setUrl(event.currentTarget.value)}
          />
          {badUrl && (
            <p id={`${urlId}-problem`} className="text-xs text-blocked">
              {t("desktopBrowser.library.badAddress")}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={folderId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.folder")}
        </label>
        <select
          id={folderId}
          className={lineField}
          value={folder}
          onChange={(event) => {
            const picked = choices.find((choice) => choice.id === event.currentTarget.value);
            if (picked !== undefined) setFolder(picked.id);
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
        <Button type="submit" variant="primary" disabled={badUrl || nameNeeded}>
          {t("desktopBrowser.library.save")}
        </Button>
      </div>
    </form>
  );
}
