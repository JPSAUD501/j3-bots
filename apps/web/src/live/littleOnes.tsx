// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LittleOneHistoryState } from "@j3-bots/client-runtime";
import { useLittleOne } from "@j3-bots/client-runtime/react";
import type { LittleOneId } from "@j3-bots/contracts";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

/** Reads one open little one's history for as long as it stays open. */
function HistoryReader({
  id,
  onState,
}: {
  readonly id: LittleOneId;
  readonly onState: (id: LittleOneId, state: LittleOneHistoryState) => void;
}) {
  const state = useLittleOne(id);
  const report = useEffectEvent(onState);
  useEffect(() => {
    if (state !== null) report(id, state);
  }, [id, state]);
  return null;
}

/** The little ones whose history is open, and each history as it is read. */
export interface LittleOneHistories {
  /** A little one's history while it is open; null before anything arrived. */
  readonly history: (id: LittleOneId) => LittleOneHistoryState | null;
  readonly open: (id: LittleOneId) => void;
  readonly close: (id: LittleOneId) => void;
  /** What reads the open histories: render it once, anywhere under the client. */
  readonly readers: ReactNode;
}

/** Reads the history of each little one the operator opens, for as long as it stays open. */
export function useLittleOneHistories(): LittleOneHistories {
  const [open, setOpen] = useState<ReadonlySet<LittleOneId>>(new Set());
  const [states, setStates] = useState<ReadonlyMap<LittleOneId, LittleOneHistoryState>>(new Map());
  return {
    history: (id) => states.get(id) ?? null,
    open: (id) => setOpen((ids) => new Set(ids).add(id)),
    close: (id) => {
      setOpen((ids) => new Set([...ids].filter((each) => each !== id)));
      // One opened again reads afresh, so it never shows what it was when it last closed.
      setStates((held) => new Map([...held].filter(([each]) => each !== id)));
    },
    readers: [...open].map((id) => (
      <HistoryReader
        key={id}
        id={id}
        onState={(read, state) => setStates((held) => new Map(held).set(read, state))}
      />
    )),
  };
}
