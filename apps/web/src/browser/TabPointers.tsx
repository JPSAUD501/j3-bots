// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCursor } from "@j3-bots/client-runtime";
import type { PointerVerbs } from "@j3-bots/client-runtime/wording";
import type { BotId } from "@j3-bots/contracts";
import { useEffect, useEffectEvent, useState } from "react";
import { BotCursor, type PointerBot } from "./BotCursor";
import type { Size } from "./input";

/** Where the bots' pointers come from: a view of the tab, or the page itself on the desktop. */
export interface CursorSource {
  readonly onCursor: (listener: (cursor: BrowserCursor) => void) => () => void;
}

interface ShownCursor {
  readonly cursor: BrowserCursor;
  /** The sequence of a click its pointer has yet to answer, null once answered. */
  readonly clicked: number | null;
  /** Higher for the bot that pointed later: it is drawn on top. */
  readonly layer: number;
}

/**
 * The pointers of `bots`, the bots on the tab most recent first, over a
 * page of `viewport`'s size, wherever they are drawn: over a view's picture
 * (`BotCursors`), or in the page itself on the desktop. `place` names the
 * tab and its page: when it changes, every pointer shows again where it
 * next points, coming in from behind its arrow. `verbs` are what a pointer's
 * label says it is about to do, in the person's language.
 */
export function TabPointers({
  source,
  place,
  viewport,
  bots,
  held,
  verbs,
}: {
  readonly source: CursorSource;
  readonly place: string;
  readonly viewport: Size | null;
  readonly bots: ReadonlyArray<PointerBot>;
  readonly held: boolean;
  readonly verbs: PointerVerbs | null;
}) {
  const [cursors, setCursors] = useState<ReadonlyMap<BotId, ShownCursor>>(new Map());
  const [shownOn, setShownOn] = useState(place);
  if (shownOn !== place) {
    setShownOn(place);
    setCursors(new Map());
  }

  const whose = useEffectEvent((cursor: BrowserCursor) => cursor.botId ?? bots[0]?.id ?? null);
  useEffect(() => {
    let layers = 0;
    const stop = source.onCursor((cursor) => {
      const botId = whose(cursor);
      if (botId === null) return;
      layers += 1;
      const next: ShownCursor = {
        cursor,
        clicked: cursor.action === "click" ? cursor.sequence : null,
        layer: layers,
      };
      setCursors((now) => new Map(now).set(botId, next));
    });
    return stop;
  }, [source]);

  const showing = viewport !== null && viewport.width > 0 && viewport.height > 0;
  return (
    <span className="pointer-events-none absolute inset-0 block">
      {showing &&
        bots.flatMap((bot) => {
          const shown = cursors.get(bot.id);
          if (shown === undefined) return [];
          return [
            <BotCursor
              key={bot.id}
              bot={bot}
              point={shown.cursor}
              page={viewport}
              layer={shown.layer}
              clicked={shown.clicked}
              onAnswered={(answered) =>
                setCursors((now) => {
                  const current = now.get(bot.id);
                  return current?.clicked === answered
                    ? new Map(now).set(bot.id, { ...current, clicked: null })
                    : now;
                })
              }
              held={held}
              verbs={verbs}
            />,
          ];
        })}
    </span>
  );
}
