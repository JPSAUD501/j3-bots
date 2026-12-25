// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type OpeningBubble,
  openingShape,
  type OpeningVoices,
} from "@j3-bots/client-runtime/presentation";
import { useTimelineOpening } from "@j3-bots/client-runtime/react";
import { type ReactNode, type Ref, useState } from "react";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { botCorners, bubbleClass, operatorCorners } from "./MessageBubble";
import { speakerGutter } from "./Speaker";

/**
 * What scrolls a conversation, and how the conversation opens: its rows
 * settle in as they are drawn, and one that takes a moment to read shows the
 * shape of its bubbles until then, at the end where its rows will be
 * (`useTimelineOpening`). Mount one per conversation, in a `relative`
 * column. It is reversed, so the view stays pinned to the newest entry as
 * entries arrive, and it scrolls up and down only: nothing in it is laid out
 * past its sides, and something that came to would not make it scroll sideways.
 */
export function TimelineScroller({
  ref,
  read,
  rows,
  voices,
  column,
  className,
  still = false,
  children,
}: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly read: boolean;
  readonly rows: number;
  readonly voices: OpeningVoices;
  /** The width and room of the column its rows, and the shape before them, stand in. */
  readonly column: string;
  /** What only the column of its rows takes. */
  readonly className?: string | undefined;
  /** It opens inside something that moves already, so rows ready at once do not move too. */
  readonly still?: boolean;
  readonly children: ReactNode;
}) {
  const opening = useTimelineOpening({ read, rows });
  const opened = opening === "open" || opening === "giving-way";
  const [atOnce] = useState(opened);
  return (
    <>
      <div
        ref={ref}
        className={cn(
          "flex min-h-0 flex-1 flex-col-reverse overflow-x-hidden overflow-y-auto [overflow-anchor:auto]",
          // Nothing of it shows before its rows, not even who is answering in a room.
          !opened && "opacity-0",
          opened && !(still && atOnce) && "conversation-open",
        )}
      >
        <div className={cn("flex w-full flex-col", column, className)}>{children}</div>
      </div>
      {(opening === "shape" || opening === "giving-way") && (
        <Shape voices={voices} column={column} leaving={opening === "giving-way"} />
      )}
    </>
  );
}

/** The shape of a conversation's last bubbles, over the end where they will be. */
function Shape({
  voices,
  column,
  leaving,
}: {
  readonly voices: OpeningVoices;
  readonly column: string;
  readonly leaving: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-hidden={leaving}
      className={cn(
        "pointer-events-none absolute inset-0 flex flex-col justify-end overflow-hidden transition-opacity duration-(--duration-state) ease-out starting:opacity-0",
        leaving && "opacity-0",
      )}
    >
      <span className="sr-only">{t("details.loading")}</span>
      {/* It breathes as every `skeleton` does, apart from the fade in and out, which can meet. */}
      <div
        aria-hidden
        className={cn(
          "flex w-full animate-[skeleton-breathe_1.4s_ease-in-out_350ms_infinite_alternate] flex-col motion-reduce:animate-none",
          column,
        )}
      >
        {openingShape(voices).map((bubble, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- the shape never changes
          <ShapeBubble key={index} bubble={bubble} faces={voices !== "bot"} />
        ))}
      </div>
    </div>
  );
}

function ShapeBubble({
  bubble: { own, lines, width, last },
  faces,
}: {
  readonly bubble: OpeningBubble;
  /** Several bots speak, so each one's face is beside the last bubble of its run. */
  readonly faces: boolean;
}) {
  const beside = faces && !own;
  return (
    <div className={cn("mt-2 flex flex-col", own && "items-end", beside && speakerGutter)}>
      {beside && last && (
        <span className="absolute start-0 bottom-0 size-7 rounded-full bg-muted" />
      )}
      <div
        className={cn("bg-muted", bubbleClass, own ? operatorCorners.single : botCorners.single)}
        style={{ width: `calc(var(--layout-bubble-width) * ${width / 100})` }}
      >
        <div style={{ height: `${lines}lh` }} />
      </div>
    </div>
  );
}
