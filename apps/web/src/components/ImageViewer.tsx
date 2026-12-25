// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { type Attachment, ATTACHMENT_PREVIEW_EDGE } from "@j3-bots/contracts";
import { DownloadIcon, XIcon } from "lucide-react";
import { motion } from "@j3-bots/design-tokens";
import { useEffect, useState } from "react";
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
  const [unsized, setUnsized] = useState(false);
  // Bytes named as an image that do not decode as one.
  const [undrawable, setUndrawable] = useState(false);
  const failed = image?._tag === "failed" || undrawable;
  const standIn = preview?._tag === "shown" && !failed && !unsized ? preview : null;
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
        {standIn !== null && (
          <Preview
            url={standIn.url}
            photoEdge={standIn.photoEdge}
            leaving={drawn}
            onUnsized={() => setUnsized(true)}
          />
        )}
        {image?._tag === "shown" && !undrawable ? (
          <img
            src={image.url}
            alt={name}
            onLoad={() => setDrawn(true)}
            onError={() => setUndrawable(true)}
            className={cn(
              "max-h-full max-w-full rounded-md object-contain shadow-overlay transition-opacity duration-(--duration-state) ease-out",
              !drawn && "opacity-0",
            )}
          />
        ) : (
          <p
            role="status"
            className={standIn !== null ? "sr-only" : "text-sm text-viewer-muted-foreground"}
          >
            {failed
              ? source._tag === "file"
                ? t(undrawable ? "file.cannotOpen" : "file.unreachable", { name })
                : t("work.image.unavailable")
              : t("file.opening")}
          </p>
        )}
      </div>
    </>
  );
}

/**
 * A photo's preview in the very frame the photo itself will have: as large as
 * the photo, and no larger than the window lets it be. It holds while the
 * photo fades in over it, then goes, so the two never thin out together.
 */
function Preview({
  url,
  photoEdge,
  leaving,
  onUnsized,
}: {
  url: string;
  /** The longest edge of the photo itself, in pixels; null when it is not known. */
  photoEdge: number | null;
  /** The photo itself is drawn. */
  leaving: boolean;
  /** How large the photo will be is not known, so its preview does not show. */
  onUnsized: () => void;
}) {
  const [frame, setFrame] = useState<{ readonly width: number; readonly ratio: number } | null>(
    null,
  );
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    // The photo's fade in, then its own out.
    const timer = window.setTimeout(() => setGone(true), 2 * motion.state);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  if (gone) return null;
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
        const longest = Math.max(width, height);
        // Smaller than a preview gets, it is as large as the photo; else it may be a smaller copy.
        const edge = photoEdge ?? (longest === ATTACHMENT_PREVIEW_EDGE ? null : longest);
        if (edge === null) onUnsized();
        else setFrame({ width: (edge * width) / longest, ratio: width / height });
      }}
      style={
        frame === null
          ? undefined
          : {
              width: `min(${frame.width}px, 100cqw, 100cqh * ${frame.ratio})`,
              aspectRatio: frame.ratio,
            }
      }
      className={cn(
        "max-w-none rounded-md transition-opacity duration-(--duration-state) ease-out",
        frame === null && "invisible",
        leaving && "opacity-0 delay-(--duration-state) motion-reduce:delay-0",
      )}
    />
  );
}
