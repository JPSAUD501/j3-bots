// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCursor } from "@j3-bots/client-runtime";
import { pointerVerbs } from "@j3-bots/client-runtime/wording";
import type { BrowserPointerAim } from "@j3-bots/contracts";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../app/context";
import { type CursorSource, TabPointers } from "../browser/TabPointers";
import type { PointerBot } from "../browser/BotCursor";

/** The page the stage stands for, in its own px. */
const PAGE = { width: 640, height: 280 };
/** How long the script runs before it starts again, in seconds. */
const LOOP = 15;

/** One moment of the script, `at` seconds in. */
type Beat =
  | {
      readonly at: number;
      readonly bot: 0 | 1;
      readonly point: readonly [number, number];
      readonly click: boolean;
      readonly aim?: BrowserPointerAim;
    }
  | { readonly at: number; readonly held: boolean };

/** The still page's elements the bots act on, in its px, with their names. */
const DIRECT = { x: 40, y: 64, width: 168, height: 32 };
const EMAIL = { x: 232, y: 94, width: 160, height: 32 };
const SEARCH = { x: 470, y: 192, width: 104, height: 36 };

/**
 * Two bots on one tab, as a view of it draws them: they come in, move and
 * click; the person takes the tab and gives it back. Going to an element to
 * act on it, a pointer marks its corners and says what it is to do there; a
 * mouse resting on it shows why, or else its bot's name, flipped clear of
 * the page's edges. It plays on a loop.
 */
const SCRIPT: ReadonlyArray<Beat> = [
  {
    at: 0.4,
    bot: 0,
    point: [124, 80],
    click: true,
    aim: { verb: "check", box: DIRECT, name: "Direct flights only", reason: "Only direct flights" },
  },
  {
    at: 3.8,
    bot: 0,
    point: [522, 210],
    click: true,
    aim: { verb: "click", box: SEARCH, name: "Search" },
  },
  {
    at: 4.8,
    bot: 1,
    point: [312, 110],
    click: false,
    aim: { verb: "type", box: EMAIL, name: "Email" },
  },
  { at: 5.8, bot: 0, point: [600, 40], click: true },
  { at: 6.6, bot: 1, point: [340, 150], click: true },
  { at: 8.8, held: true },
  { at: 10.8, held: false },
  { at: 11.6, bot: 0, point: [180, 236], click: true },
  { at: 12.4, bot: 1, point: [196, 248], click: false },
  { at: 12.7, bot: 1, point: [240, 200], click: true },
];

/** Where an element of the still page is, as shares of it, so it scales with the stage. */
const at = (box: { x: number; y: number; width: number; height: number }) => ({
  left: `${(box.x / PAGE.width) * 100}%`,
  top: `${(box.y / PAGE.height) * 100}%`,
  width: `${(box.width / PAGE.width) * 100}%`,
  height: `${(box.height / PAGE.height) * 100}%`,
});

/** The bots' pointers over a still page, played from `SCRIPT`. */
export function PointerStage({ bots }: { readonly bots: readonly [PointerBot, PointerBot] }) {
  const i18n = useI18n();
  const verbs = useMemo(() => pointerVerbs(i18n), [i18n]);
  const [listeners] = useState(() => new Set<(cursor: BrowserCursor) => void>());
  const [source] = useState<CursorSource>(() => ({
    onCursor: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  }));
  const [round, setRound] = useState(0);
  const [held, setHeld] = useState(false);
  // The script follows the two bots, whatever array they come in.
  const first = bots[0].id;
  const second = bots[1].id;
  useEffect(() => {
    // Each round's points are new ones.
    let sequence = round * SCRIPT.length;
    const timers = SCRIPT.map((beat) =>
      window.setTimeout(() => {
        if ("held" in beat) {
          setHeld(beat.held);
          return;
        }
        const botId = beat.bot === 0 ? first : second;
        sequence += 1;
        const [x, y] = beat.point;
        const cursor: BrowserCursor = {
          action: beat.click ? "click" : "move",
          x,
          y,
          botId,
          aim: beat.aim ?? null,
          sequence,
        };
        for (const listener of listeners) listener(cursor);
      }, beat.at * 1000),
    );
    const again = window.setTimeout(() => setRound((now) => now + 1), LOOP * 1000);
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      window.clearTimeout(again);
    };
  }, [first, second, listeners, round]);
  return (
    <div
      className="relative max-w-xl overflow-hidden rounded-lg border border-border bg-background"
      style={{ aspectRatio: `${PAGE.width} / ${PAGE.height}` }}
    >
      {/* The still page: a box, a field and a button, where the bots act. */}
      <span className="absolute flex items-center gap-2 text-sm text-foreground" style={at(DIRECT)}>
        <span className="size-4 rounded-sm border border-border" />
        Direct flights only
      </span>
      <span
        className="absolute flex items-center rounded-md border border-border px-2 text-sm text-muted-foreground"
        style={at(EMAIL)}
      >
        Email
      </span>
      <span
        className="absolute flex items-center justify-center rounded-md bg-foreground text-sm font-medium text-background"
        style={at(SEARCH)}
      >
        Search
      </span>
      <TabPointers
        source={source}
        place={`round ${round}`}
        viewport={PAGE}
        bots={bots}
        held={held}
        verbs={verbs}
      />
    </div>
  );
}
