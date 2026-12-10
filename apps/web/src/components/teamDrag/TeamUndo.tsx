// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, RoomId } from "@j3-bots/contracts";
import { useEffect, useEffectEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../app/context";

/**
 * What a drop just did, which Undo takes back while the bots have not been
 * woken: a room formed, or a bot that joined one. A drop that failed says
 * so, with nothing to undo.
 */
export type UndoOffer =
  | { readonly _tag: "formed"; readonly id: number; readonly text: string; readonly roomId: RoomId }
  | {
      readonly _tag: "joined";
      readonly id: number;
      readonly text: string;
      readonly roomId: RoomId;
      readonly botId: BotId;
    }
  | { readonly _tag: "failed"; readonly text: string };

/**
 * A bar at the bottom of the window that says what the drop did, with Undo
 * while there is time, its time running out as a line under it. It goes by
 * itself. It is announced by `TeamDrag`'s own region, not here.
 */
export function TeamUndo({
  offer,
  undoFor,
  onUndo,
  onDone,
}: {
  readonly offer: UndoOffer | null;
  /** How long Undo is offered, in ms: less than the server waits before it wakes the bots. */
  readonly undoFor: number;
  readonly onUndo: (offer: UndoOffer) => void;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const done = useEffectEvent(onDone);
  useEffect(() => {
    if (offer === null) return;
    const timer = window.setTimeout(done, undoFor);
    return () => window.clearTimeout(timer);
  }, [offer, undoFor]);
  if (offer === null) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center tablet:justify-start">
      <div
        key={offer._tag === "failed" ? offer.text : offer.id}
        className="pointer-events-auto relative flex max-w-sm animate-[toast-in_var(--duration-pop)_var(--ease-pop)] items-center gap-3 overflow-hidden rounded-lg bg-foreground py-2 ps-4 pe-2 text-sm text-background shadow-overlay"
      >
        <span className="min-w-0 flex-1 py-0.5">{offer.text}</span>
        {offer._tag !== "failed" && (
          <>
            <button
              type="button"
              onClick={() => onUndo(offer)}
              className="pressable shrink-0 cursor-pointer rounded-md px-2.5 py-1 font-medium text-background underline-offset-2 hover:bg-background/15 focus-visible:outline-2 focus-visible:outline-background"
            >
              {t("teamDrag.undo")}
            </button>
            <span
              aria-hidden
              className="undo-time absolute inset-x-0 bottom-0 h-0.5 origin-left bg-background/40"
              style={{ animationDuration: `${undoFor}ms` }}
            />
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
