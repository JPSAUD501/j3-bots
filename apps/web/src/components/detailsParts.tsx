// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";

/** A part of the details, under its quiet title. */
export function DetailsSection({
  title,
  action,
  children,
}: {
  /** None for the one list of a page its bar names. */
  title?: string | undefined;
  /** Beside the title, at its end: a list's See all. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="px-5 pt-5">
      {title !== undefined && (
        <div className="mb-2 flex min-h-5 items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** A row of the details that opens something: it fills on hover and takes the row's press. */
export const rowButton =
  "pressable pressable-row flex w-full min-w-0 items-start gap-3 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** A quiet sentence where a list would be, level with what its rows hold. */
export function Quiet({ children }: { children: ReactNode }) {
  return <p className="appear px-2 text-sm text-muted-foreground">{children}</p>;
}

/** What the danger zone holds: last and on its own, below a hairline. */
export function Apart({ children }: { children: ReactNode }) {
  return (
    <section className="mx-5 mt-6 flex flex-col items-start gap-3 border-t border-border pt-5">
      {children}
    </section>
  );
}
