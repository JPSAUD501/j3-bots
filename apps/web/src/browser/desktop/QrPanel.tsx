// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import { type DesktopBrowserCommand, MAX_QR_TEXT } from "@j3-bots/desktop-bridge";
import { generate } from "lean-qr";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "../../app/context";
import { PairingQr } from "../../components/PairingQr";
import { Button } from "../../components/ui/button";
import { lineField } from "../../components/ui/field";
import { cn } from "../../lib/cn";
import { popup } from "./controls";

// Create QR code, as Chrome's: the page's address as a QR code under the
// bar, the address editable, the code following it; the picture copied, or
// saved where the person picks. Plain black on white, with no mark in it.

/** How long Copy says the picture was copied. */
const COPIED_SHOWN_MS = 2_000;

/** Whether a QR code holds `text`: past what its largest version holds, none does. */
const fits = (text: string) => {
  try {
    generate(text);
    return true;
  } catch {
    return false;
  }
};

export function QrPanel({
  url,
  anchor,
  open,
  onOpen,
  command,
}: {
  /** The page's address, which the code starts with. */
  readonly url: string;
  /** What the panel hangs under: the bar. */
  readonly anchor: Element;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const fieldId = useId();
  const [text, setText] = useState(url);
  const [copied, setCopied] = useState(false);
  // Opened again, or on another page, it starts from the page's address.
  const [openedOn, setOpenedOn] = useState({ open, url });
  if (openedOn.open !== open || openedOn.url !== url) {
    setOpenedOn({ open, url });
    if (open) setText(url);
    setCopied(false);
  }
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const held = useMemo(() => text !== "" && fits(text), [text]);
  const site = useMemo(() => {
    try {
      return new URL(text).hostname;
    } catch {
      return "";
    }
  }, [text]);
  const keep = (to: "clipboard" | "file") => {
    command({ _tag: "qrCode", text, site, to });
    if (to === "clipboard") setCopied(true);
  };
  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="end"
          sideOffset={6}
          className="z-50"
        >
          <Popover.Popup className={cn(popup, "flex w-80 flex-col gap-3 p-4")}>
            <Popover.Title className="font-medium">
              {t("desktopBrowser.share.qrTitle")}
            </Popover.Title>
            <div className="flex size-56 items-center justify-center self-center">
              {held ? (
                <PairingQr
                  text={text}
                  label={t("desktopBrowser.share.qrLabel", { text })}
                  className="size-56 rounded-lg"
                />
              ) : (
                <p className="text-center text-sm text-muted-foreground">
                  {t(
                    text === "" ? "desktopBrowser.share.qrEmpty" : "desktopBrowser.share.qrTooLong",
                  )}
                </p>
              )}
            </div>
            <label htmlFor={fieldId} className="sr-only">
              {t("desktopBrowser.share.qrText")}
            </label>
            <input
              id={fieldId}
              className={lineField}
              value={text}
              maxLength={MAX_QR_TEXT}
              spellCheck={false}
              onChange={(event) => setText(event.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" disabled={!held} onClick={() => keep("clipboard")}>
                {t(copied ? "desktopBrowser.share.copied" : "desktopBrowser.share.copy")}
              </Button>
              <Button size="sm" variant="primary" disabled={!held} onClick={() => keep("file")}>
                {t("desktopBrowser.share.download")}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
