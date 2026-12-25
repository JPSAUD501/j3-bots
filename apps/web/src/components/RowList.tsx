// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ReactNode, useRef } from "react";
import { useFoldedHeight } from "../lib/useFoldedHeight";
import { ReorderList, ReorderRow } from "./ReorderList";

/**
 * A list on a page: a row that goes fades where it stood as the rows after it,
 * and what follows the list, close up, and a row that comes makes its room the
 * same way. The rows it is first drawn with are simply there.
 */
export function RowList<T>({
  items,
  keyOf,
  className,
  empty = null,
  children,
}: {
  readonly items: ReadonlyArray<T>;
  readonly keyOf: (item: T) => string;
  readonly className?: string | undefined;
  /** What says there are none, once the last row has gone too. */
  readonly empty?: ReactNode;
  /** What a row holds. */
  readonly children: (item: T) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const keys = items.map(keyOf);
  useFoldedHeight(root, keys.join("\n"));
  return (
    <div ref={root} className={className}>
      <ReorderList view={{ keys, query: "" }}>
        {items.map((item) => (
          <ReorderRow key={keyOf(item)} rowKey={keyOf(item)}>
            {children(item)}
          </ReorderRow>
        ))}
      </ReorderList>
      {items.length === 0 && empty}
    </div>
  );
}
