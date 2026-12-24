// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotColor,
  eases,
  motion as durations,
  placeSpeech,
  resolveAvatar,
  speech,
  type SpeechArea,
  speechBeat,
  speechColors,
  speechFrame,
  speechGrown,
  speechHolds,
  type SpeechPlace,
  speechReading,
  speechText,
  springs,
} from "@j3-bots/design-tokens";
import type {
  ScreenMark,
  ScreenMarks as ScreenMarksState,
  ScreenNotes,
  ScreenPart,
  ScreenReading,
  ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { play } from "../lib/motion";
import { ScreenCursor } from "./ScreenCursor";
import { ScreenDrawing } from "./ScreenDrawing";
import { Beak, longestLine, NOTE_ROOM, noteLook } from "./Speech";

type Size = Pick<SpeechArea, "width" | "height">;

/** A frame on the screen, and its words; one the app no longer names fades (`leaving`). */
interface Drawn {
  readonly box: ScreenMark;
  readonly leaving: boolean;
}

const nextDrawn = (
  before: ReadonlyArray<Drawn>,
  marks: ReadonlyArray<ScreenMark>,
): ReadonlyArray<Drawn> => {
  const now = new Set(marks.map(({ id }) => id));
  return [
    ...before.flatMap(({ box }) => (now.has(box.id) ? [] : [{ box, leaving: true }])),
    ...marks.map((box) => ({ box, leaving: false })),
  ];
};

const fading = (leaving: boolean): CSSProperties => ({
  opacity: leaving ? 0 : 1,
  transition: `opacity ${durations.state}ms ${eases.out}`,
});

const areaOf = ({ from, to }: ScreenPart): SpeechArea => ({
  x: from.x,
  y: from.y,
  width: to.x - from.x,
  height: to.y - from.y,
});

/**
 * What a bot draws over the person's screen (decision 0192), in its color
 * and over whatever the screen shows: frames around parts of it, each with a
 * note whose beak touches it, what it drew by hand, and its own pointer. It fills the area that
 * holds it, whose pixels are the screen's logical ones, and takes no click.
 */
export function ScreenMarks({
  bot,
  marks,
  drawing,
  cursor,
  bar,
  reading,
  onNotes,
}: ScreenMarksState & {
  /** Told where the notes are, all of them, as one comes or goes. */
  readonly onNotes: (notes: ScreenNotes) => void;
}) {
  const { color } = resolveAvatar(bot.avatar);
  const [drawn, setDrawn] = useState(() => nextDrawn([], marks));
  const [drawnOf, setDrawnOf] = useState({ marks, drawing });
  const [told, setTold] = useState(() => newWords({ marks: [], drawing: [] }, { marks, drawing }));
  if (drawnOf.marks !== marks || drawnOf.drawing !== drawing) {
    setDrawnOf({ marks, drawing });
    if (drawnOf.marks !== marks) setDrawn(nextDrawn(drawn, marks));
    const words = newWords(drawnOf, { marks, drawing });
    if (words !== "") setTold(words);
  }
  useEffect(() => {
    if (!drawn.some(({ leaving }) => leaving)) return;
    const timer = window.setTimeout(
      () => setDrawn((now) => now.filter(({ leaving }) => !leaving)),
      durations.state,
    );
    return () => window.clearTimeout(timer);
  }, [drawn]);

  const area = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const element = area.current;
    if (element === null) return;
    const measure = () => setScreen({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={area} className="pointer-events-none absolute inset-0 overflow-hidden select-none">
      {/* Read out once, whole: never word by word as it shows, nor again as others go. */}
      <span role="status" className="sr-only">
        {told}
      </span>
      {screen !== null && (
        <>
          <ScreenDrawing drawing={drawing} screen={screen} color={color} />
          <Frames
            // On another screen, everything is placed anew.
            key={`${screen.width} ${screen.height}`}
            drawn={drawn}
            bar={bar}
            reading={reading}
            screen={screen}
            color={color}
            onNotes={onNotes}
          />
          <ScreenCursor cursor={cursor} bar={bar} screen={screen} color={color} />
        </>
      )}
    </div>
  );
}

/** What a note is known by: other words in the same frame are another note. */
const noteOf = ({ id, text }: ScreenMark) => `${id} ${text}`;

const notesIn = (marks: ReadonlyArray<ScreenMark>) => marks.filter(({ text }) => text !== null);

type Written = Pick<ScreenMarksState, "marks" | "drawing">;

/** The words of `now` that were not there `before`, of its notes and then of what it drew; empty when none came. */
const newWords = (before: Written, now: Written): string => {
  const notes = new Set(notesIn(before.marks).map(noteOf));
  const strokes = new Set(before.drawing.map(({ id }) => id));
  return [
    ...notesIn(now.marks).flatMap((box) => (notes.has(noteOf(box)) ? [] : [box.text])),
    ...now.drawing.flatMap(({ id, shape }) =>
      shape._tag === "text" && !strokes.has(id) ? [shape.text] : [],
    ),
  ].join("\n");
};

const partOf = ({ x, y, width, height }: SpeechArea): ScreenPart => ({
  from: { x, y },
  to: { x: x + width, y: y + height },
});

/** A frame as it is drawn, for what it is around. */
interface Framed extends Drawn {
  readonly frame: SpeechArea;
}

/** The place of every note there is: those with one keep it, and the others get theirs from their size. */
const placeNotes = (
  notes: ReadonlyMap<string, HTMLElement>,
  places: ReadonlyMap<string, SpeechPlace>,
  {
    all,
    framed,
    bar,
    reading,
    screen,
  }: {
    readonly all: ReadonlyArray<Framed>;
    /** Those whose frame shows. */
    readonly framed: ReadonlyArray<Framed>;
    readonly bar: ScreenPart | null;
    readonly reading: ScreenReading | null;
    readonly screen: Size;
  },
): ReadonlyMap<string, SpeechPlace> => {
  const next = new Map<string, SpeechPlace>();
  for (const { box } of all) {
    const kept = places.get(noteOf(box));
    if (kept !== undefined) next.set(noteOf(box), kept);
  }
  const read = reading === null ? () => 0 : speechReading(reading, screen);
  for (const { box, frame, leaving } of all) {
    const name = noteOf(box);
    const note = notes.get(name);
    if (leaving || note === undefined || next.has(name)) continue;
    const others = [
      ...framed.flatMap((other) => (other.box === box || other.leaving ? [] : [other.frame])),
      ...[...next.values()].map((placed) => placed.area),
    ].map((other) => speechGrown(other, speech.apart));
    const blocked = bar === null ? others : [...others, areaOf(bar)];
    const placed = (widest: number) => {
      note.style.maxWidth = `${widest}px`;
      const around = { screen: { x: 0, y: 0, ...screen }, blocked, read };
      return placeSpeech(frame, sizeOfNote(note), around);
    };
    const whole = placed(speechText(screen.height).widest);
    const narrow = whole.clear ? whole : placed(speech.narrow);
    next.set(name, narrow.clear ? narrow : whole);
  }
  return next;
};

function Frames({
  drawn,
  bar,
  reading,
  screen,
  color,
  onNotes,
}: {
  readonly drawn: ReadonlyArray<Drawn>;
  readonly bar: ScreenPart | null;
  readonly reading: ScreenReading | null;
  readonly screen: Size;
  readonly color: BotColor;
  readonly onNotes: (notes: ScreenNotes) => void;
}) {
  const all: ReadonlyArray<Framed> = drawn.map(({ box, leaving }) => ({
    box,
    leaving,
    frame: speechFrame(areaOf(box.part), screen),
  }));
  // Around another frame, one would only be more lines: its note alone says what it is about.
  const framed = all.filter(
    ({ frame }, index) =>
      !all.some(
        (other, at) =>
          at !== index &&
          speechHolds(frame, other.frame) &&
          (at < index || !speechHolds(other.frame, frame)),
      ),
  );

  const notes = useRef(new Map<string, HTMLElement>());
  // Each is placed once, whole, before it is seen: it never moves under the eyes that read it.
  const [places, setPlaces] = useState<ReadonlyMap<string, SpeechPlace>>(new Map());
  const place = useEffectEvent(() => {
    const next = placeNotes(notes.current, places, { all, framed, bar, reading, screen });
    setPlaces((was) =>
      next.size === was.size && [...next.keys()].every((name) => was.has(name)) ? was : next,
    );
  });
  useLayoutEffect(() => place());

  const placed: ScreenNotes = drawn.flatMap(({ box, leaving }) => {
    const at = leaving ? undefined : places.get(noteOf(box));
    return at === undefined ? [] : [{ id: box.id, part: partOf(at.area) }];
  });
  const which = placed.map(({ id, part }) => `${id} ${part.from.x} ${part.from.y}`).join();
  const told = useRef("");
  useEffect(() => {
    // The app sends the marks again as the bar moves off a note: it is told of none twice.
    if (told.current === which) return;
    told.current = which;
    onNotes(placed);
  });

  return (
    <>
      {framed.map(({ box, frame, leaving }) => (
        <Frame
          key={box.id}
          frame={frame}
          screen={screen}
          ink={speechColors(color).ink}
          leaving={leaving}
        />
      ))}
      {all.map(({ box, leaving }) => {
        if (box.text === null) return null;
        const name = noteOf(box);
        const at = places.get(name);
        return at === undefined ? (
          <span
            key={`${name} unplaced`}
            ref={(note) => {
              if (note !== null) notes.current.set(name, note);
              return () => void notes.current.delete(name);
            }}
            className={noteClass}
            style={{
              ...noteLook(color, screen.height),
              ...NOTE_PADDING,
              visibility: "hidden",
            }}
          >
            {box.text}
          </span>
        ) : (
          <Note
            key={name}
            text={box.text}
            place={at}
            look={noteLook(color, screen.height)}
            color={color}
            leaving={leaving}
          />
        );
      })}
    </>
  );
}

const noteClass = "absolute top-0 left-0 block w-max text-balance break-words";
const NOTE_PADDING: CSSProperties = {
  padding: `${NOTE_ROOM.top}px ${NOTE_ROOM.side}px ${NOTE_ROOM.bottom}px`,
};

/** A note is as wide as its longest line. */
const sizeOfNote = (note: HTMLElement): Size => {
  const around = 2 * (NOTE_ROOM.side + speech.noteEdge);
  return {
    width: Math.min(note.offsetWidth, Math.ceil(longestLine(note)) + around + 1),
    height: note.offsetHeight,
  };
};

const insetOf = ({ x, y, width, height }: SpeechArea, screen: Size) =>
  `${y}px ${screen.width - x - width}px ${screen.height - y - height}px ${x}px`;

/** The line around a part of the screen, which closes on it from outside. */
function Frame({
  frame,
  screen,
  ink,
  leaving,
}: {
  readonly frame: SpeechArea;
  readonly screen: Size;
  readonly ink: string;
  readonly leaving: boolean;
}) {
  const line = useRef<HTMLSpanElement>(null);
  const close = useEffectEvent(() => {
    if (line.current === null) return;
    const from = insetOf(speechGrown(frame, speech.closesFrom), screen);
    play(line.current, [{ inset: from }, { inset: insetOf(frame, screen) }], springs.slide);
    play(line.current, [{ opacity: 0 }, { opacity: 1 }], { duration: 90, easing: "linear" });
  });
  useLayoutEffect(() => close(), []);
  return (
    <span
      ref={line}
      aria-hidden
      className="absolute block"
      style={{
        inset: insetOf(frame, screen),
        border: `${speech.line}px solid ${ink}`,
        borderRadius: speech.radius,
        boxShadow: speech.frameShadow,
        ...fading(leaving),
      }}
    />
  );
}

/** Where a note's beak ends: on its frame's line. */
const tipOf = ({ side, area, beak }: SpeechPlace): ScreenSpot => {
  switch (side) {
    case "below":
      return { x: beak, y: area.y - speech.reach };
    case "above":
      return { x: beak, y: area.y + area.height + speech.reach };
    case "right":
      return { x: area.x - speech.reach, y: beak };
    case "left":
      return { x: area.x + area.width + speech.reach, y: beak };
  }
};

/** Where the beak stands on the note's own edge. */
const footOf = ({ side, area, beak }: SpeechPlace): ScreenSpot => {
  switch (side) {
    case "below":
      return { x: beak, y: area.y };
    case "above":
      return { x: beak, y: area.y + area.height };
    case "right":
      return { x: area.x, y: beak };
    case "left":
      return { x: area.x + area.width, y: beak };
  }
};

/** What the bot says about a part of the screen: it opens from its beak, and its words come one by one. */
function Note({
  text,
  place,
  look,
  color,
  leaving,
}: {
  readonly text: string;
  readonly place: SpeechPlace;
  readonly look: CSSProperties;
  readonly color: BotColor;
  readonly leaving: boolean;
}) {
  const note = useRef<HTMLSpanElement>(null);
  const words = text.split(/(?<=\s)/);
  const open = useEffectEvent(() => {
    if (note.current === null) return;
    const delay = speech.opensAfter;
    play(
      note.current,
      [{ transform: `scale(${speech.opensFrom})` }, { transform: "none" }],
      springs.pop,
      { delay },
    );
    play(note.current, SEEN, { duration: 120, easing: "linear" }, { delay });
    const beat = speechBeat(words.length);
    for (const [at, word] of [...note.current.querySelectorAll("[data-word]")].entries()) {
      play(word, SEEN, { duration: 140, easing: "linear" }, { delay: delay + at * beat });
    }
  });
  useLayoutEffect(() => open(), []);
  const { area, side } = place;
  const tip = tipOf(place);
  return (
    <span style={fading(leaving)} className="absolute inset-0 block">
      <span
        ref={note}
        className="absolute inset-0 block"
        style={{ transformOrigin: `${tip.x}px ${tip.y}px` }}
      >
        <span
          aria-hidden
          className={noteClass}
          style={{ ...look, ...NOTE_PADDING, left: area.x, top: area.y, width: area.width }}
        >
          {words.map((word, at) => (
            // The words of one note never change.
            // oxlint-disable-next-line react/no-array-index-key
            <span key={at} data-word="">
              {word}
            </span>
          ))}
        </span>
        <Beak color={color} side={side} at={footOf(place)} />
      </span>
    </span>
  );
}

const SEEN: ReadonlyArray<Keyframe> = [{ opacity: 0 }, { opacity: 1 }];
