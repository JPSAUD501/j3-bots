// SPDX-License-Identifier: AGPL-3.0-or-later
import { pageOpens, pageTitle, pageWords } from "@j3-bots/client-runtime/presentation";
import type { AskedPage } from "@j3-bots/contracts";
import { GlobeIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { useLinkOpener } from "./linkOpener";
import { InlineChipRemove, inlineDraftChip, inlineSentChip } from "./Quotes";

/**
 * A page of the browser a message asks its bot about (decision 0121), as a
 * chip in its text: the site's icon, then what on the page was asked about
 * (the words selected, a link's words, or that it is an image), then the
 * page's title, both cut short. For the page itself, its title alone.
 */

/** What a page's chip says of it: its words before the title, if any, and the title. */
function usePageFace(page: AskedPage) {
  const { t } = useI18n();
  const title = pageTitle(page);
  const words = page.asked._tag === "image" ? t("page.image") : pageWords(page);
  const quoted = page.asked._tag === "selection" && words !== null ? `“${words}”` : words;
  // In full, as a tooltip and to a screen reader: what, where from, and the address.
  const full = [quoted, title, pageOpens(page)].filter((part) => part !== null).join("\n");
  return { title, words: quoted, full };
}

function PageFace({ page, size }: { readonly page: AskedPage; readonly size: string }) {
  const { title, words } = usePageFace(page);
  return (
    <>
      {page.icon === undefined ? (
        <GlobeIcon aria-hidden className={cn(size, "shrink-0 opacity-70")} />
      ) : (
        <img alt="" src={page.icon} className={cn(size, "shrink-0 rounded-[3px]")} />
      )}
      {words !== null && <span className="min-w-0 shrink truncate">{words}</span>}
      <span
        className={cn("min-w-0 truncate", words !== null && "max-w-[8em] shrink-[2] opacity-70")}
      >
        {title}
      </span>
    </>
  );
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
  const { full } = usePageFace(page);
  return (
    <span title={full} className={cn(inlineDraftChip, "max-w-64 gap-1")}>
      <span className="sr-only">{t("page.asking")}:</span>
      <PageFace page={page} size="size-3.5" />
      <InlineChipRemove label={t("page.remove")} unavailable={unavailable} onRemove={onRemove} />
    </span>
  );
}

/** Whether a tap may open `url`: a web page, as a link in a message is. */
const opensOnTap = (url: string) => /^https?:\/\//iu.test(url);

/**
 * A page a sent message asks about, where the operator put it in its text: its
 * chip, which opens the page (or the link it asks about) as a link in a
 * message does.
 */
export function InlineSentPage({ page }: { readonly page: AskedPage }) {
  const { t } = useI18n();
  const opener = useLinkOpener();
  const { full } = usePageFace(page);
  const href = pageOpens(page);
  const face = <PageFace page={page} size="size-[1.05em]" />;
  if (!opensOnTap(href)) {
    return (
      <span title={full} className={cn(inlineSentChip, "max-w-[min(20em,100%)]")}>
        <span className="sr-only">{t("page.asking")}:</span>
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
      title={full}
      aria-label={t("page.open", {
        title: page.asked._tag === "link" ? (pageWords(page) ?? href) : pageTitle(page),
      })}
      aria-description={full}
      onClick={open}
      className={cn(
        inlineSentChip,
        "max-w-[min(20em,100%)] cursor-pointer transition-colors duration-(--duration-fast) ease-out hover:bg-[color-mix(in_oklab,currentColor_17%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
      )}
    >
      {face}
    </a>
  );
}
