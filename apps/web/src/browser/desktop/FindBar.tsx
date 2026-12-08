// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { PageBubble } from "./PageBubble";
import { useFoundIn } from "./state";

// Finding in the page, as Chrome's find box: in the top corner of the page,
// over it, which does not move. It opens on the text selected in the page, or
// on what was looked for last, all of it selected, and finds as the person
// types: which match of how many, Enter and Shift+Enter for the next and the
// one before, as F3 and Ctrl+G do wherever the keys are. Escape closes it,
// the match found left selected on the page, which has the keys again.

/** A tab's find box: what it looks for, whether it is open, and each time it was asked for. */
export interface FindBox {
  readonly text: string;
  readonly open: boolean;
  /** Counts each time the box was asked for: each one has it take the keys again. */
  readonly asked: number;
}

export const CLOSED_FIND: FindBox = { text: "", open: false, asked: 0 };

export function FindBar({
  bridge,
  tab,
  box,
  area,
  inPage,
  onText,
  onStep,
  onClose,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: BrowserTabRef;
  readonly box: FindBox;
  /** The page's area, whose top corner the box sits in. */
  readonly area: HTMLElement | null;
  readonly inPage: boolean;
  /** The person typed: the box looks for `text` now. */
  readonly onText: (text: string) => void;
  /** The next match, or the one before. */
  readonly onStep: (forward: boolean) => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const found = useFoundIn(bridge, tab);
  // Each time it is asked for, it has the keys, its text all selected to type over: once the
  // field is there, which its window may open after the ask, and once for each ask.
  const [field, setField] = useState<HTMLInputElement | null>(null);
  const focusedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!box.open || field === null || focusedFor.current === box.asked) return;
    focusedFor.current = box.asked;
    field.focus();
    field.select();
  }, [box.open, box.asked, field]);
  const control =
    "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-(--duration-fast) outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none";
  return (
    <PageBubble
      bridge={bridge}
      bubble="find"
      open={box.open}
      place={{ at: "corner", area, align: "end" }}
      focus={box.asked}
      inPage={inPage}
      role="search"
      label={t("desktopBrowser.find")}
      className="flex h-11 items-center gap-1 ps-3 pe-1.5"
    >
      <input
        ref={setField}
        aria-label={t("desktopBrowser.find")}
        placeholder={t("desktopBrowser.find")}
        spellCheck={false}
        value={box.text}
        onChange={(event) => onText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onStep(!event.shiftKey);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
        className="w-48 bg-transparent outline-none placeholder:text-muted-foreground"
      />
      <span
        aria-live="polite"
        className="min-w-12 px-1 text-end text-xs whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {box.text !== "" &&
          found !== null &&
          (found.matches === 0
            ? t("desktopBrowser.find.none")
            : t("desktopBrowser.find.count", {
                active: String(found.active),
                matches: String(found.matches),
              }))}
      </span>
      <span aria-hidden className="mx-1 h-5 w-px bg-border" />
      <button
        type="button"
        className={control}
        aria-label={t("desktopBrowser.find.previous")}
        title={t("desktopBrowser.find.previous")}
        disabled={box.text === ""}
        onClick={() => onStep(false)}
      >
        <Icon icon={ChevronUpIcon} />
      </button>
      <button
        type="button"
        className={control}
        aria-label={t("desktopBrowser.find.next")}
        title={t("desktopBrowser.find.next")}
        disabled={box.text === ""}
        onClick={() => onStep(true)}
      >
        <Icon icon={ChevronDownIcon} />
      </button>
      <button
        type="button"
        className={control}
        aria-label={t("desktopBrowser.find.close")}
        title={t("desktopBrowser.find.close")}
        onClick={onClose}
      >
        <Icon icon={XIcon} />
      </button>
    </PageBubble>
  );
}
