// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { TimelineItem } from "@j3-bots/client-runtime/presentation";
import { BotId, CommandId, EntryId, EntryOrder } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import { useConversationView } from "./conversationView";
import type { ConversationView } from "./data";
import { FIRST_DRAWN, MORE_DRAWN, useDrawnRows } from "./drawnRows";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** Rows `from` to `to` (not included) of a long conversation, each its own entry. */
const span = (from: number, to: number): TimelineItem[] =>
  Array.from({ length: to - from }, (_, at) => ({
    kind: "unknown",
    key: `e${from + at}`,
    id: EntryId.make(`e${from + at}`),
    order: EntryOrder.make(from + at),
  }));

const divider = (before: number): TimelineItem => ({
  kind: "divider",
  key: `divider-e${before}`,
  at: DateTime.makeUnsafe(before * 60_000),
});

let container: HTMLDivElement;
let root: Root;

/** A timeline's rows as a list of their keys, with what draws more. */
function Probe({
  id,
  rows,
  resumeFrom = null,
}: {
  readonly id: string | null;
  readonly rows: TimelineItem[];
  readonly resumeFrom?: string | null;
}) {
  const drawn = useDrawnRows(id, rows, resumeFrom);
  return (
    <>
      {drawn.earlier && <p data-earlier />}
      <button type="button" data-more onClick={drawn.drawEarlier} />
      <button type="button" data-reach onClick={() => drawn.drawEntry(EntryId.make("e40"))} />
      <ol>
        {drawn.rows.map((row) => (
          <li key={row.key}>{row.key}</li>
        ))}
      </ol>
    </>
  );
}

type Item = ConversationView["items"][number];

const message = ((): Item => {
  const found = Object.values(sampleTeam(SAMPLE_NOW).entries)
    .flat()
    .find((entry) => entry._tag === "message");
  if (found === undefined) throw new Error("The sample has no message");
  return { ...found, commandId: null };
})();
/** A hundred messages of a conversation, `e0` to `e99`. */
const history: ReadonlyArray<Item> = Array.from({ length: 100 }, (_, at) => ({
  ...message,
  id: EntryId.make(`e${at}`),
  order: EntryOrder.make(at),
}));
/** A message that waits to be sent. */
const waiting: Item = {
  _tag: "outgoing",
  commandId: CommandId.make("waiting"),
  target: { _tag: "conversation", botId: BotId.make("scout") },
  text: "On my way",
  attachments: [],
  mentions: null,
  labels: [],
  createdAt: SAMPLE_NOW,
  status: { _tag: "sending" },
};

/** A conversation in its timeline, as the shell shows it. */
function Conversation({ phase, items }: Pick<ConversationView, "phase" | "items">) {
  const [timeline, setTimeline] = useState<HTMLElement | null>(null);
  const { drawnRows, earlier } = useConversationView({
    selectionKey: "bot:scout",
    target: null,
    view: { phase, items, answered: true, stale: false, hasOlder: false, loadingOlder: false },
    bot: null,
    timeline,
    markRead: () => {},
    loadOlder: () => {},
    revealEntry: () => Promise.resolve("missing"),
  });
  return (
    <div ref={setTimeline} data-timeline>
      <button type="button" data-more onClick={earlier?.show} />
      <ol>
        {drawnRows.map((row) => (
          <li key={row.key}>{row.key}</li>
        ))}
      </ol>
    </div>
  );
}

const show = (rows: TimelineItem[], id: string | null = "bot:scout") =>
  act(() => root.render(<Probe id={id} rows={rows} />));
const drawnKeys = () => [...container.querySelectorAll("li")].map((li) => li.textContent);
const earlier = () => container.querySelector("[data-earlier]") !== null;
const press = (button: "more" | "reach") =>
  act(async () => container.querySelector<HTMLElement>(`[data-${button}]`)?.click());

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});

describe("what a conversation's timeline draws", () => {
  it("opens with the newest rows, and keeps them as new ones arrive and older ones load", () => {
    show(span(100, 200));
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN);
    expect(earlier()).toBe(true);
    const first = drawnKeys()[0];

    show(span(100, 205));
    expect(drawnKeys()[0]).toBe(first);
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN + 5);

    show([...span(0, 100), ...span(100, 205)]);
    expect(drawnKeys()[0]).toBe(first);
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN + 5);
  });

  it("draws more above what it draws when asked, down to the first row loaded", async () => {
    const rows = span(0, 70);
    show(rows);
    await press("more");
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN + MORE_DRAWN);
    await press("more");
    expect(drawnKeys()).toHaveLength(70);
    expect(earlier()).toBe(false);
  });

  it("begins with the time before its first row, and keeps that row once older ones take the time", () => {
    const rows = [...span(0, 69), divider(69), ...span(69, 100)];
    show(rows);
    expect(drawnKeys()[0]).toBe("e70");
    // A time standing before that row is drawn with it.
    show([...span(0, 70), divider(70), ...span(70, 100)]);
    expect(drawnKeys().slice(0, 2)).toEqual(["divider-e70", "e70"]);
    // Older entries close enough to it leave the row without its time: the row stays drawn.
    show(span(0, 100));
    expect(drawnKeys()[0]).toBe("e70");
  });

  it("draws an entry asked for once it is loaded, with rows above it to stand in the middle", async () => {
    show(span(100, 200));
    await press("reach");
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN);
    show([...span(0, 100), ...span(100, 200)]);
    expect(drawnKeys()[0]).toBe("e30");
    expect(drawnKeys().at(-1)).toBe("e199");
  });

  it("draws everything loaded when the browser is asked to find in the page", () => {
    show(span(0, 100));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true }));
    });
    expect(drawnKeys()).toHaveLength(100);
    expect(earlier()).toBe(false);
  });

  it("opens another conversation, or the same one again, at its newest rows", async () => {
    show(span(0, 100));
    await press("more");
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN + MORE_DRAWN);
    show(span(0, 100), "bot:atlas");
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN);
  });

  it("opens a conversation left scrolled up from where its drawing began then", () => {
    show(span(0, 100), "bot:atlas");
    act(() => root.render(<Probe id="bot:scout" rows={span(0, 100)} resumeFrom="e20" />));
    expect(drawnKeys()[0]).toBe("e20");
    expect(earlier()).toBe(true);
  });

  it("goes back to where it was read after it is read again, unless a message is sent meanwhile", async () => {
    const timeline = () => container.querySelector<HTMLElement>("[data-timeline]");
    const open = (phase: ConversationView["phase"], items: ReadonlyArray<Item>) =>
      act(() => root.render(<Conversation phase={phase} items={items} />));
    const leave = () => act(() => root.render(null));

    open("ready", history);
    await press("more");
    const from = drawnKeys()[0];
    act(() => {
      timeline()?.scrollTo({ top: -900 });
      timeline()?.dispatchEvent(new Event("scroll"));
    });
    leave();

    open("loading", [waiting]);
    expect(drawnKeys().at(-1)).toBe("waiting");
    open("ready", [...history, waiting]);
    expect(drawnKeys()[0]).toBe(from);
    expect(timeline()?.scrollTop).toBe(-900);
    leave();

    open("loading", []);
    open("loading", [waiting]);
    open("ready", [...history, waiting]);
    expect(drawnKeys()).toHaveLength(FIRST_DRAWN);
    expect(timeline()?.scrollTop).toBe(0);
  });
});
