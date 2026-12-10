// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteLetter } from "@j3-bots/client-runtime/presentation";
import type { BrowserTabIcon } from "@j3-bots/contracts";
import { useState } from "react";
import { cn } from "../../lib/cn";

/**
 * A site's icon, or its letter where the browser has none of it, or the
 * place has none to give, as a bookmark and a visit of the history do.
 */
export function SiteTile({
  url,
  title,
  icon = null,
  className,
}: {
  readonly url: string;
  readonly title: string;
  readonly icon?: BrowserTabIcon | null;
  readonly className?: string;
}) {
  // The icon a tile could not draw, so a new one is tried and the same one is not.
  const [broken, setBroken] = useState<string | null>(null);
  const drawn = icon !== null && icon !== broken;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md text-2xs font-semibold text-muted-foreground",
        !drawn && "bg-muted",
        className,
      )}
    >
      {drawn ? (
        // Drawn at its own size at most: the browser draws a site's icon 32 pixels a side.
        <img
          alt=""
          src={icon}
          draggable={false}
          onError={() => setBroken(icon)}
          className="size-full max-h-8 max-w-8 object-contain"
        />
      ) : (
        siteLetter(url, title)
      )}
    </span>
  );
}
