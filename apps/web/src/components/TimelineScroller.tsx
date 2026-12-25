// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type OpeningBubble,
  openingShape,
  type OpeningVoices,
} from "@j3-bots/client-runtime/presentation";
import { SHAPE_HOLD, useTimelineOpening } from "@j3-bots/client-runtime/react";
import { springs } from "@j3-bots/design-tokens";
import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { play } from "../lib/motion";
import { botCorners, bubbleClass, operatorCorners } from "./MessageBubble";
import { speakerGutter } from "./Speaker";

/** `conversation-open` (index.css), for the rows that come in over one already there. */
const openingMotion = [{ opacity: 0, transform: "translateY(6px)" }, {}];

/** The rows a timeline draws in `column`. */
const rowsIn = (column: HTMLElement) => [
  ...column.querySelectorAll<HTMLElement>("[data-slot=timeline] > *"),
];

/**
 * What scrolls a conversation, and how the conversation opens: what it holds
 * settles in as it is drawn, and one that takes a moment to read shows the
 * shape of its bubbles until then, at the end where its rows will be
 * (`useTimelineOpening`). A message sent meanwhile is drawn at once, under the
 * shape, and stays as the rest settles in over it. Mount one per
 * conversation, in a `relative` column. It is reversed, so the view stays
 * pinned to the newest entry as entries arrive, and it scrolls up and down
 * only: nothing in it is laid out past its sides, and something that came to
 * would not make it scroll sideways.
 */
export function TimelineScroller({
  ref,
  read,
  rows,
  voices,
  column,
  className,
  still = false,
  empty = null,
  children,
}: {
  readonly ref?: Ref<HTMLDivElement>;
  /** The conversation has been read, so what it shows is all there is. */
  readonly read: boolean;
  /** How many rows it draws: before it is read, the messages sent meanwhile. */
  readonly rows: number;
  readonly voices: OpeningVoices;
  /** The width and room of the column its rows, and the shape before them, stand in. */
  readonly column: string;
  /** What only the column of its rows takes. */
  readonly className?: string | undefined;
  /** It opens inside something that moves already, so rows ready at once do not move too. */
  readonly still?: boolean;
  /** What stands in place of its rows in a conversation with none, once that is known. */
  readonly empty?: ReactNode;
  readonly children: ReactNode;
}) {
  const opening = useTimelineOpening(read);
  const opened = opening === "open" || opening === "giving-way";
  const [atOnce] = useState(opened);
  const [sent, setSent] = useState(false);
  if (!opened && sent !== rows > 0) setSent(rows > 0);
  const own = useRef<HTMLDivElement>(null);
  // How tall what was sent meanwhile is: the shape stands over it.
  const [lift, setLift] = useState(0);
  const before = useRef<ReadonlySet<Element> | null>(null);
  // After every render: what was sent grows as more is, or as one of them fails.
  useLayoutEffect(() => {
    const drawn = own.current;
    if (drawn === null) return;
    if (!opened) {
      const { paddingTop, paddingBottom } = getComputedStyle(drawn);
      const room = Number.parseFloat(paddingTop) + Number.parseFloat(paddingBottom);
      setLift(sent ? drawn.offsetHeight - room : 0);
      before.current = sent ? new Set(rowsIn(drawn)) : null;
      return;
    }
    if (before.current === null) return;
    for (const row of rowsIn(drawn)) {
      if (!before.current.has(row)) play(row, openingMotion, springs.soft);
    }
    before.current = null;
  });
  return (
    <>
      {empty !== null ? (
        <div className={cn("flex min-h-0 flex-1 flex-col", !atOnce && "conversation-open")}>
          {empty}
        </div>
      ) : (
        <div
          ref={ref}
          className={cn(
            "flex min-h-0 flex-1 flex-col-reverse overflow-x-hidden overflow-y-auto [overflow-anchor:auto]",
            // Nothing of it shows before its rows, not even who is answering in a room.
            !opened && !sent && "opacity-0",
            opened && !sent && !(still && atOnce) && "conversation-open",
          )}
        >
          <div ref={own} className={cn("flex w-full flex-col", column, className)}>
            {children}
          </div>
        </div>
      )}
      {(opening === "shape" || opening === "giving-way") && (
        <Shape voices={voices} column={column} lift={lift} leaving={opening === "giving-way"} />
      )}
    </>
  );
}

/** The shape of a conversation's last bubbles, over the end where they will be. */
function Shape({
  voices,
  column,
  lift,
  leaving,
}: {
  readonly voices: OpeningVoices;
  readonly column: string;
  /** How far over that end it stands, in px. */
  readonly lift: number;
  readonly leaving: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-hidden={leaving}
      className={cn(
        "pointer-events-none absolute inset-0 flex flex-col justify-end overflow-hidden transition-opacity duration-(--duration-state) ease-out starting:opacity-0",
        leaving && "opacity-0 motion-reduce:delay-0!",
      )}
      style={leaving ? { transitionDelay: `${SHAPE_HOLD}ms` } : undefined}
    >
      <span className="sr-only">{t("details.loading")}</span>
      <div
        className="transition-[translate] duration-(--duration-soft) ease-soft"
        style={{ translate: `0 ${-lift}px` }}
      >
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
