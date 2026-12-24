// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { FIRST_MESSAGE_WAIT_MS } from "@j3-bots/client-runtime/presentation";
import type { Bot, Entry } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { Composer } from "../components/Composer";
import { SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import type { ConversationView } from "./data";
import { useFirstMessage } from "./firstMessage";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const team = sampleTeam(SAMPLE_NOW);
/** A new bot, its hello still to come. */
const fresh: Bot = {
  ...team.bots.moss,
  opening: true,
  openingStarted: false,
  state: { _tag: "idle" },
};
/** Each test's opening turn, started a minute after the one before, so that each is its own. */
let turns = 0;
const nextTurn = (): DateTime.Utc => DateTime.add(SAMPLE_NOW, { minutes: ++turns });
/** `fresh` writing its first message, in the turn started at `since`. */
const writing = (since: DateTime.Utc, stalled = false): Bot => ({
  ...fresh,
  openingStarted: true,
  state: { _tag: "thinking", since, stalled, typing: true, retrying: false },
});
/** `fresh` once its opening has ended, its turn in `state`. */
const ended = (state: Bot["state"]): Bot => ({
  ...fresh,
  opening: false,
  openingStarted: false,
  state,
});
const hello = ((): Entry => {
  const found = Object.values(team.entries)
    .flat()
    .find((entry) => entry._tag === "message");
  if (found === undefined) throw new Error("The sample has no message");
  return found;
})();
const view = (items: ReadonlyArray<Entry>): ConversationView => ({
  phase: "ready",
  answered: true,
  stale: false,
  items,
  hasOlder: false,
  loadingOlder: false,
});

/** The composer of a bot's conversation, as the shell gives it the bot's first message. */
function Harness({ bot, shown }: { bot: Bot; shown: ConversationView }) {
  const [value, setValue] = useState(told.initial);
  const { paused } = useFirstMessage(bot, shown);
  return (
    <Composer
      draftKey="draft"
      recipient={bot.profile.name}
      value={value}
      onValueChange={setValue}
      onSend={() => told.sent.push(value)}
      paused={paused}
    />
  );
}

let told: { initial: string; sent: Array<string> };
let root: Root;
let container: HTMLElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  told = { initial: "", sent: [] };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const show = (bot: Bot, items: ReadonlyArray<Entry> = []) =>
  act(() => root.render(<Harness bot={bot} shown={view(items)} />));
/** Leaves the conversation, as for another one, and comes back to it. */
const away = () => act(() => root.render(<></>));
const field = () => {
  const found = container.querySelector<HTMLElement>("[data-composer]");
  if (found === null) throw new Error("No composer field");
  return found;
};
const paused = () => container.querySelector("[data-paused]") !== null;
const shownText = () => container.textContent ?? "";
const pressEnter = () =>
  act(() => {
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

describe("the composer while a new bot writes its first message", () => {
  it("is muted and takes nothing, saying the bot is writing, once the bot's first turn runs", () => {
    show(writing(nextTurn()));

    expect(paused()).toBe(true);
    expect(field().getAttribute("aria-readonly")).toBe("true");
    expect(shownText()).toContain("Moss is writing…");
  });

  it("takes messages again the moment the first message lands, with the draft written before", () => {
    told.initial = "Can you check my calendar?";
    const bot = writing(nextTurn());
    show(bot);
    expect(paused()).toBe(true);
    pressEnter();
    expect(told.sent).toEqual([]);
    // The draft stays, under the composer's word on why it waits.
    expect(shownText()).toContain("Can you check my calendar?");

    show(bot, [hello]);

    expect(paused()).toBe(false);
    expect(field().hasAttribute("aria-readonly")).toBe(false);
    pressEnter();
    expect(told.sent).toEqual(["Can you check my calendar?"]);
  });

  it("takes messages again at once when the first turn fails", () => {
    show(writing(nextTurn()));
    expect(paused()).toBe(true);

    show(ended({ _tag: "blocked", failure: "provider-error", retryAt: null }));

    expect(paused()).toBe(false);
  });

  it("takes messages again when the first turn stops without a word", () => {
    show(writing(nextTurn()));
    expect(paused()).toBe(true);

    show(ended({ _tag: "idle" }));

    expect(paused()).toBe(false);
  });

  it("takes messages while the opening waits to start, as for the bot that made it", () => {
    show(fresh);

    expect(paused()).toBe(false);
  });

  it("takes messages again once the turn shows stalled, and does not wait again when it goes on", () => {
    const since = nextTurn();
    show(writing(since));
    expect(paused()).toBe(true);

    show(writing(since, true));
    expect(paused()).toBe(false);

    show(writing(since));
    expect(paused()).toBe(false);
  });

  it("never waits longer than a turn takes to show as stalled, though the conversation is left and shown again", () => {
    vi.useFakeTimers({ now: DateTime.toEpochMillis(SAMPLE_NOW) });
    const bot = writing(nextTurn());
    show(bot);
    act(() => vi.advanceTimersByTime(FIRST_MESSAGE_WAIT_MS / 2));
    away();
    show(bot);
    act(() => vi.advanceTimersByTime(FIRST_MESSAGE_WAIT_MS / 2 - 1_000));
    expect(paused()).toBe(true);

    act(() => vi.advanceTimersByTime(1_000));

    expect(paused()).toBe(false);
    away();
    show(bot);
    expect(paused()).toBe(false);
  });
});
