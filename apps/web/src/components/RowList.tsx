// SPDX-License-Identifier: AGPL-3.0-or-later
import { eases, motion, stage } from "@j3-bots/design-tokens";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { play } from "../lib/motion";
import { useFocusAfterRow } from "../lib/useFocusAfterRow";
import { useFoldedHeight } from "../lib/useFoldedHeight";
import { ReorderList, ReorderRow } from "./ReorderList";

/**
 * A list on a page: a row that goes fades where it stood as the rows after it,
 * and what follows the list, close up, and a row that comes makes its room the
 * same way. The rows it is first drawn with are simply there. Focus on a row
 * that goes moves to the next one, or on to what follows the list.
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
  const listed = keys.length > 0;
  const [hadRows, setHadRows] = useState(listed);
  if (listed && !hadRows) setHadRows(true);
  useFoldedHeight(root, keys.join("\n"));
  const focus = useFocusAfterRow(root, keys);
  return (
    <div ref={root} className={className} {...focus}>
      <ReorderList view={{ keys, query: "" }}>
        {items.map((item) => (
          <ReorderRow key={keyOf(item)} rowKey={keyOf(item)}>
            {children(item)}
          </ReorderRow>
        ))}
      </ReorderList>
      {!listed && (hadRows ? <AfterLastRow>{empty}</AfterLastRow> : empty)}
    </div>
  );
}

/** Fades in what takes the last row's place, once that row has faded. */
function AfterLastRow({ children }: { readonly children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (root.current === null) return;
    const fade = { duration: motion.state, easing: eases.out };
    play(root.current, [{ opacity: 0 }, { opacity: 1 }], fade, { delay: stage.rowLeave });
  }, []);
  return <div ref={root}>{children}</div>;
}
