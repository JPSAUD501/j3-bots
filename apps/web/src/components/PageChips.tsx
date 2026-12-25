// SPDX-License-Identifier: AGPL-3.0-or-later
import { pageOpens, pageTitle, pageWords } from "@j3-bots/client-runtime/presentation";
import type { AskedPage } from "@j3-bots/contracts";
import { type IconSize, iconSizes } from "@j3-bots/design-tokens";
import { GlobeIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { useLinkOpener } from "./linkOpener";
import { InlineChipRemove, inlineDraftChip, inlineSentChip, inlineSentChipPress } from "./Quotes";
import { Icon } from "./ui/icon";

/**
 * A page of the browser a message asks its bot about (decision 0123), as a
 * chip in its text: the site's icon, then what on the page was asked about
 * (the words selected, a link's words, or that it is an image), then the
 * page's title, both cut short. For the page itself, its title alone. In
 * full, as a tooltip and to a screen reader: what, where from, and the
 * address.
 */
function usePageFace(
  page: AskedPage,
  size: IconSize,
): { readonly face: ReactNode; readonly tip: string } {
  const { t } = useI18n();
  const title = pageTitle(page);
  const asked = page.asked._tag === "image" ? t("page.image") : pageWords(page);
  const words = page.asked._tag === "selection" && asked !== null ? `“${asked}”` : asked;
  return {
    tip: [words, title, pageOpens(page)].filter((part) => part !== null).join("\n"),
    face: (
      <>
        <span className="sr-only">{t("page.asking")}:</span>
        {page.icon === undefined ? (
          <Icon icon={GlobeIcon} size={size} className="opacity-70" />
        ) : (
          <img
            alt=""
            src={page.icon}
            width={iconSizes[size]}
            height={iconSizes[size]}
            className="shrink-0 rounded-sm"
          />
        )}
        {words === null ? (
          <span className="min-w-0 truncate">{title}</span>
        ) : (
          // Short of room, the two share it evenly, so a few words show whole before the title does.
          <span className="grid min-w-0 grid-cols-[auto_fit-content(8em)] justify-start gap-1">
            <span className="truncate">{words}</span>
            <span className="truncate opacity-70">{title}</span>
          </span>
        )}
      </>
    ),
  };
}

/**
 * A page the draft asks about, where its mark stands in the text: its chip,
 * and a way out. The field deletes it whole, as one character.
 */
export function InlineDraftPage({
  page,
  onRemove,
  unavailable,
}: {
  readonly page: AskedPage;
  readonly onRemove: () => void;
  readonly unavailable: boolean;
}) {
  const { t } = useI18n();
  const { face, tip } = usePageFace(page, "sm");
  return (
    <span
      title={tip}
      className={cn(inlineDraftChip, "max-w-[min(--spacing(64),calc(100%-(--spacing(1))))] gap-1")}
    >
      {face}
      <InlineChipRemove label={t("page.remove")} unavailable={unavailable} onRemove={onRemove} />
    </span>
  );
}

/**
 * A page a sent message asks about, where the operator put it in its text:
 * its chip, which opens a web page (the link it asks about, or else the
 * page) as a link in a message does.
 */
export function InlineSentPage({ page }: { readonly page: AskedPage }) {
  const opener = useLinkOpener();
  const href = pageOpens(page);
  const { face, tip } = usePageFace(page, "md");
  if (!/^https?:\/\//iu.test(href)) {
    return (
      <span title={tip} className={inlineSentChip}>
        {face}
      </span>
    );
  }
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    const plain =
      event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
    if (opener !== null && plain && opener(href)) event.preventDefault();
  };
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={tip}
      onClick={open}
      className={cn(inlineSentChip, inlineSentChipPress)}
    >
      {face}
    </a>
  );
}
