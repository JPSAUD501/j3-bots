// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { type Attachment, ATTACHMENT_PREVIEW_EDGE } from "@j3-bots/contracts";
import { DownloadIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { useHeldWhileClosing } from "../lib/useHeldWhileClosing";
import { type ImageSource, useImage } from "./attachmentImages";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

/**
 * An image, over everything, as large as the window lets it be without
 * cropping: a file's, or one a bot looked at while it worked. Escape, a click
 * beside it or Close puts it away; a file's Save keeps a copy of it. A photo
 * starts as its preview, which its bubble has drawn already, and crosses to
 * the whole of it.
 */
export function ImageViewer({
  image,
  onClose,
  onSave,
}: {
  /** The image shown; null while none is. */
  image: ImageSource | null;
  onClose: () => void;
  onSave: (attachment: Attachment) => void;
}) {
  const { held, closed } = useHeldWhileClosing(image);
  return (
    <Dialog.Root
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) closed();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-viewer transition-opacity duration-(--duration-state) ease-out data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed inset-0 z-40 flex flex-col pt-[max(env(safe-area-inset-top),var(--controls-height))] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-viewer-foreground outline-none transition-opacity duration-(--duration-state) ease-out data-ending-style:opacity-0 data-starting-style:opacity-0">
          {held !== null && (
            <Shown key={held.opening} source={held.value} onClose={onClose} onSave={onSave} />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Shown({
  source,
  onClose,
  onSave,
}: {
  source: ImageSource;
  onClose: () => void;
  onSave: (attachment: Attachment) => void;
}) {
  const { t } = useI18n();
  const image = useImage(source);
  const preview = useImage(
    source._tag === "file" ? { _tag: "preview", attachment: source.attachment } : null,
  );
  const [drawn, setDrawn] = useState(false);
  const failed = image?._tag === "failed";
  const name = source._tag === "file" ? source.attachment.name : t("work.image.title");
  return (
    <>
      <div className="flex items-center gap-2 p-2 ps-4">
        <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-medium">{name}</Dialog.Title>
        {source._tag === "file" && (
          <Button
            variant="ghost"
            size="icon"
            className="text-viewer-foreground hover:bg-viewer-pressed"
            onClick={() => onSave(source.attachment)}
            aria-label={t("file.save", { name })}
          >
            <Icon icon={DownloadIcon} />
          </Button>
        )}
        <Dialog.Close
          render={
            <Button
              variant="ghost"
              size="icon"
              className="text-viewer-foreground hover:bg-viewer-pressed"
              aria-label={t("file.viewer.close")}
            />
          }
        >
          <Icon icon={XIcon} />
        </Dialog.Close>
      </div>
      {/* A click beside the image closes it; one on the image does not. */}
      <div
        className="grid [container-type:size] min-h-0 flex-1 grid-cols-1 grid-rows-1 place-items-center p-4 pt-0 *:[grid-area:1/1]"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {preview?._tag === "shown" && !failed && <Preview url={preview.url} leaving={drawn} />}
        {image?._tag === "shown" ? (
          <img
            src={image.url}
            alt={name}
            onLoad={() => setDrawn(true)}
            className={cn(
              "max-h-full max-w-full rounded-md object-contain shadow-overlay transition-opacity duration-(--duration-state) ease-out",
              !drawn && "opacity-0",
            )}
          />
        ) : (
          <p
            role="status"
            className={
              preview?._tag === "shown" && !failed
                ? "sr-only"
                : "text-sm text-viewer-muted-foreground"
            }
          >
            {failed
              ? source._tag === "file"
                ? t("file.unreachable", { name })
                : t("work.image.unavailable")
              : t("file.opening")}
          </p>
        )}
      </div>
    </>
  );
}

/**
 * A photo's preview in the frame the photo itself will have, until that is
 * drawn over it: as large as the window lets it be once the preview is a
 * smaller copy, and its own size when the photo was no larger.
 */
function Preview({ url, leaving }: { url: string; leaving: boolean }) {
  const [size, setSize] = useState<{ readonly width: number; readonly height: number } | null>(
    null,
  );
  const scaled =
    size !== null && Math.max(size.width, size.height) === ATTACHMENT_PREVIEW_EDGE
      ? size.width / size.height
      : null;
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
        setSize({ width, height })
      }
      style={
        scaled === null
          ? undefined
          : { width: `min(100cqw, 100cqh * ${scaled})`, aspectRatio: scaled }
      }
      className={cn(
        "max-h-full max-w-full rounded-md transition-opacity duration-(--duration-state) ease-out",
        size === null && "invisible",
        // It goes once the photo has faded in over it, so the two never thin out together.
        leaving && "opacity-0 delay-(--duration-state)",
      )}
    />
  );
}
