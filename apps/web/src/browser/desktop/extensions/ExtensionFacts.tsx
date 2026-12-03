// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionReach } from "@j3-bots/contracts";
import { PuzzleIcon } from "lucide-react";
import { cn } from "../../../lib/cn";
import { useExtensionWords } from "./words";
import { Icon } from "../../../components/ui/icon";

// What the person is told of an extension from the Chrome Web Store before
// it is added or removed (decision 0129): the review over the browser's
// window and a bot's card in a conversation show the same.

/**
 * The extension's own icon, or a puzzle piece for one with none, in a box
 * `className` sizes.
 */
export function ExtensionIcon({
  icon,
  className,
}: {
  readonly icon: string | null;
  readonly className?: string;
}) {
  return icon === null ? (
    <span
      className={cn("flex shrink-0 items-center justify-center text-muted-foreground", className)}
    >
      <Icon icon={PuzzleIcon} size="2xl" />
    </span>
  ) : (
    <img alt="" src={icon} className={cn("shrink-0", className)} />
  );
}

/** What it says it does, and what it can reach, in sentences. */
export function ExtensionAbout({
  description,
  reach,
}: {
  readonly description: string;
  readonly reach: BrowserExtensionReach;
}) {
  const words = useExtensionWords();
  const asks = words.asks(reach);
  return (
    <>
      {description !== "" && <span className="text-muted-foreground">{description}</span>}
      <span className="flex flex-col gap-0.5">
        <span>{words.sites(reach)}</span>
        {asks !== null && <span>{asks}</span>}
        {words.missing(reach).map((sentence) => (
          <span key={sentence} className="text-muted-foreground">
            {sentence}
          </span>
        ))}
      </span>
    </>
  );
}
