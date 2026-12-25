// SPDX-License-Identifier: AGPL-3.0-or-later
import { Collapsible } from "@base-ui/react/collapsible";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { useKeptWhileLeaving } from "../lib/useKeptWhileLeaving";
import { panelClass } from "./foldPanel";

/**
 * What comes and goes among other things, `children`, or null while there is
 * none: it opens and closes on `slide`, so what follows it moves over rather
 * than jumps, and keeps what it said until it has closed. What is there from
 * the start is simply there: key it by what it is about, so that another
 * conversation's, or another bot's, is too. Its own space goes inside it, as
 * padding: closed, it takes none.
 */
export function Fold({ children }: { readonly children: ReactNode }) {
  const { shown, leaving } = useKeptWhileLeaving(children === false ? null : children);
  return (
    <Collapsible.Root open={shown !== null && !leaving}>
      <Collapsible.Panel className={cn(panelClass, leaving && "pointer-events-none")}>
        {shown}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
